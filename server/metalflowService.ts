import { ZERO_COST_METALFLOW_DAILY_LIMIT } from './zeroCostGuard.ts';

const METALFLOW_BASE_URL = 'https://metalflowapi.com/api/v1';

export interface MetalflowSymbolConfig {
  symbol: string;
  metal: 'XAU' | 'XAG' | 'XPT' | 'XPD';
  currency: string;
  baseName: string;
  quoteName: string;
  instrumentType: string;
}

export const METALFLOW_SYMBOL_MAP: Record<string, MetalflowSymbolConfig> = {
  'XAU/USD': {
    symbol: 'XAU/USD',
    metal: 'XAU',
    currency: 'USD',
    baseName: 'Gold Spot',
    quoteName: 'US Dollar',
    instrumentType: 'Precious Metal',
  },
  'XAG/USD': {
    symbol: 'XAG/USD',
    metal: 'XAG',
    currency: 'USD',
    baseName: 'Silver Spot',
    quoteName: 'US Dollar',
    instrumentType: 'Precious Metal',
  },
  'XPT/USD': {
    symbol: 'XPT/USD',
    metal: 'XPT',
    currency: 'USD',
    baseName: 'Platinum Spot',
    quoteName: 'US Dollar',
    instrumentType: 'Precious Metal',
  },
  'XPD/USD': {
    symbol: 'XPD/USD',
    metal: 'XPD',
    currency: 'USD',
    baseName: 'Palladium Spot',
    quoteName: 'US Dollar',
    instrumentType: 'Precious Metal',
  },
};

export const ALL_KNOWN_INTERVALS = new Set([
  '1min',
  '5min',
  '15min',
  '30min',
  '1h',
  '4h',
  '1day',
  '1week',
]);
export const METALFLOW_SUPPORTED_INTERVALS = new Set(['1day']);

export interface MetalflowCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  previousClose: number | null;
  datetimeUtc: string;
  isComplete: boolean;
  isOhlcTrue: boolean;
}

export interface MetalflowSpotQuote {
  symbol: string;
  metal: string;
  currency: string;
  price: number;
  open24h: number | null;
  high24h: number | null;
  low24h: number | null;
  change24h: number | null;
  change24hPercent: number | null;
  timestamp: string;
  delaySeconds: number | null;
  plan: string | null;
  fetchedAtEpochMillis: number;
}

export interface ApiUsageMetrics {
  provider: 'MetalflowAPI';
  plan: string | null;
  delaySeconds: number | null;
  totalUpstreamCalls: number;
  cacheHits: number;
  dedupedCalls: number;
  rateLimitHits: number;
  cachedHistoricalDays: number;
  appCallsToday: number;
  appDailyLimit: number;
  quotaExhausted: boolean;
  warningActive: boolean;
  externalUsageCaveat: string;
  lastCallUtc: string | null;
}

export type MetalflowHealthStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'LIMITED_ACCESS'
  | 'RATE_LIMIT_REACHED'
  | 'AUTHENTICATION_FAILED'
  | 'DATA_UNAVAILABLE';

export interface MetalflowProviderSnapshot {
  provider: 'MetalflowAPI';
  status: MetalflowHealthStatus;
  keyConfigured: boolean;
  goldReferencePrice: number | null;
  goldChange24h: number | null;
  goldChange24hPercent: number | null;
  goldQuoteTimestampUtc: string | null;
  lastSuccessfulUpdateUtc: string | null;
  lastSuccessfulUpdateEpochMs: number | null;
  dataFreshnessSeconds: number | null;
  plan: string | null;
  delaySeconds: number | null;
  supportedTimeframes: string[];
  subscriptionRestrictions: string | null;
  errorMessage: string | null;
  apiUsage: ApiUsageMetrics;
}

interface StoredDailyPoint {
  date: string; // YYYY-MM-DD UTC
  close: number;
  open?: number;
  high?: number;
  low?: number;
  isOhlcTrue: boolean;
  isComplete: true;
}

interface UpstreamResult {
  ok: boolean;
  httpStatus: number;
  data: Record<string, unknown>;
  errorCode: string | null;
  errorMessage: string | null;
}

const REQUEST_TIMEOUT_MS = 15_000;
const MIN_FORCE_REFRESH_COOLDOWN_MS = 15_000;
const DEFAULT_LATEST_TTL_MS = 90_000;
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const HISTORY_LOOKBACK_DAYS = 120;
const FREE_PLAN_HISTORICAL_WEEKDAYS = 20;
const MAX_OHLC_ENRICH_PER_SYNC = 12;

// Server-side in-memory caches & efficiency state
const latestQuoteCache = new Map<string, MetalflowSpotQuote>();
const historicalDayStore = new Map<string, Map<string, StoredDailyPoint>>();
const lastSyncedHistoricalDate = new Map<string, string>();
const inFlightEndpointRequests = new Map<string, Promise<UpstreamResult>>();
const inFlightMarketDataRequests = new Map<string, Promise<Record<string, unknown>>>();

let detectedPlan: string | null = null;
let detectedDelaySeconds: number | null = null;
let cachedSymbolsList: string[] | null = null;
let timeframeEndpointSupported: boolean | null = null;
let ohlcEndpointSupported: boolean | null = null;
let rateLimitedUntilEpochMs = 0;
let lastMetalflowStatus: MetalflowHealthStatus = 'DISCONNECTED';
let lastMetalflowSuccessUtc: string | null = null;
let lastMetalflowSuccessEpochMs: number | null = null;
let lastMetalflowError: string | null = null;
let preferredAuthHeaderMode: 'x-api-key' | 'bearer' = 'x-api-key';

const METALFLOW_EXTERNAL_CAVEAT =
  'Counts track requests initiated by this application today only; external usage on the same MetalflowAPI key also affects provider quota.';

let appDailyUtcDate = new Date().toISOString().slice(0, 10);
let appDailyCalls = 0;

function syncMetalflowDailyCounter(): number {
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (todayUtc !== appDailyUtcDate) {
    appDailyUtcDate = todayUtc;
    appDailyCalls = 0;
  }
  return appDailyCalls;
}

const usageStats = {
  totalUpstreamCalls: 0,
  cacheHits: 0,
  dedupedCalls: 0,
  rateLimitHits: 0,
  lastCallUtc: null as string | null,
};

function formatUtcHms(date: Date): string {
  return date.toISOString().slice(11, 19);
}

function toUtcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function shiftUtcDays(dateStr: string, deltaDays: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  return toUtcDateString(new Date(ms + deltaDays * 86_400_000));
}

function isWeekdayUtc(dateStr: string): boolean {
  const day = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
}

function parseIsoToMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? Date.now() : ms;
}

function normalizeSecret(raw: string | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/^x-api-key:\s*/i, '')
    .replace(/^authorization:\s*/i, '')
    .replace(/^(apikey|bearer)\s+/i, '')
    .trim();
  if (!cleaned || /^(MY_|YOUR_|PLACEHOLDER|REPLACE_ME|METALFLOW_API_KEY|METAFLOW$)/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function resolveMetalflowApiKey(): { apiKey: string | null; keySource: string | null } {
  const priorityNames = ['Metaflow', 'metaflow', 'METAFLOW', 'METALFLOW_API_KEY', 'Metalflow'];
  for (const name of priorityNames) {
    const val = normalizeSecret(process.env[name]);
    if (val) {
      return { apiKey: val, keySource: name };
    }
  }

  for (const [envName, envVal] of Object.entries(process.env)) {
    if (/^(meta_?flow|metal_?flow)(_(api_?)?key)?$/i.test(envName)) {
      const normalized = normalizeSecret(envVal);
      if (normalized) {
        return { apiKey: normalized, keySource: envName };
      }
    }
  }

  return { apiKey: null, keySource: null };
}

function sanitizeErrorText(text: string, secret?: string): string {
  let cleaned = text
    .replace(/x-api-key[:=\s]+[^\s,;]+/gi, 'X-API-Key: [REDACTED]')
    .replace(/authorization[:=\s]+bearer\s+[^\s,;]+/gi, 'Authorization: Bearer [REDACTED]');
  if (secret && secret.length >= 6) {
    cleaned = cleaned.split(secret).join('[REDACTED]');
  }
  return cleaned.slice(0, 300);
}

export function getApiUsageMetrics(): ApiUsageMetrics {
  let totalDays = 0;
  for (const symbolMap of historicalDayStore.values()) {
    totalDays += symbolMap.size;
  }
  const callsToday = syncMetalflowDailyCounter();
  const quotaExhausted =
    callsToday >= ZERO_COST_METALFLOW_DAILY_LIMIT || Date.now() < rateLimitedUntilEpochMs;
  const warningActive =
    quotaExhausted || callsToday >= Math.ceil(ZERO_COST_METALFLOW_DAILY_LIMIT * 0.75);
  return {
    provider: 'MetalflowAPI',
    plan: detectedPlan,
    delaySeconds: detectedDelaySeconds,
    totalUpstreamCalls: usageStats.totalUpstreamCalls,
    cacheHits: usageStats.cacheHits,
    dedupedCalls: usageStats.dedupedCalls,
    rateLimitHits: usageStats.rateLimitHits,
    cachedHistoricalDays: totalDays,
    appCallsToday: callsToday,
    appDailyLimit: ZERO_COST_METALFLOW_DAILY_LIMIT,
    quotaExhausted,
    warningActive,
    externalUsageCaveat: METALFLOW_EXTERNAL_CAVEAT,
    lastCallUtc: usageStats.lastCallUtc,
  };
}

export function getMetalflowProviderSnapshot(): MetalflowProviderSnapshot {
  const { apiKey } = resolveMetalflowApiKey();
  const now = Date.now();
  const callsToday = syncMetalflowDailyCounter();
  const xauQuote = latestQuoteCache.get('XAU/USD') ?? null;

  let status: MetalflowHealthStatus = lastMetalflowStatus;
  if (!apiKey) {
    status = 'AUTHENTICATION_FAILED';
  } else if (now < rateLimitedUntilEpochMs || callsToday >= ZERO_COST_METALFLOW_DAILY_LIMIT) {
    status = 'RATE_LIMIT_REACHED';
  } else if (xauQuote && status === 'DISCONNECTED') {
    status = 'CONNECTED';
  }

  const restrictions: string[] = [];
  if (detectedPlan === 'free') {
    restrictions.push('Free plan: live spot + /historical/{date} daily closes only (/timeframe & /ohlc require Starter+/Pro+); intraday candles not provided by MetalflowAPI.');
  } else if (timeframeEndpointSupported === false) {
    restrictions.push('/timeframe restricted on current plan; using incremental /historical/{date}.');
  }

  return {
    provider: 'MetalflowAPI',
    status,
    keyConfigured: Boolean(apiKey),
    goldReferencePrice: xauQuote?.price ?? null,
    goldChange24h: xauQuote?.change24h ?? null,
    goldChange24hPercent: xauQuote?.change24hPercent ?? null,
    goldQuoteTimestampUtc: xauQuote?.timestamp ?? null,
    lastSuccessfulUpdateUtc: lastMetalflowSuccessUtc,
    lastSuccessfulUpdateEpochMs: lastMetalflowSuccessEpochMs,
    dataFreshnessSeconds:
      lastMetalflowSuccessEpochMs !== null
        ? Math.max(0, Math.floor((now - lastMetalflowSuccessEpochMs) / 1000))
        : null,
    plan: detectedPlan,
    delaySeconds: detectedDelaySeconds,
    supportedTimeframes: ['D1'],
    subscriptionRestrictions: restrictions.length > 0 ? restrictions.join(' ') : null,
    errorMessage: !apiKey
      ? 'METALFLOW_API_KEY is not configured in deployment environment variables (Railway Variables or local server secrets).'
      : lastMetalflowError,
    apiUsage: getApiUsageMetrics(),
  };
}

function getLatestTtlMs(): number {
  if (detectedDelaySeconds && detectedDelaySeconds > 0) {
    // Respect plan update window while preventing overly frequent polling
    return Math.max(60_000, Math.min(300_000, detectedDelaySeconds * 1000));
  }
  return DEFAULT_LATEST_TTL_MS;
}

async function callMetalflowEndpoint(
  endpointPath: string,
  queryParams: Record<string, string>,
  apiKey: string
): Promise<UpstreamResult> {
  const url = new URL(`${METALFLOW_BASE_URL}${endpointPath}`);
  for (const [k, v] of Object.entries(queryParams)) {
    url.searchParams.set(k, v);
  }
  const dedupKey = url.toString();

  const existingFlight = inFlightEndpointRequests.get(dedupKey);
  if (existingFlight) {
    usageStats.dedupedCalls += 1;
    return existingFlight;
  }

  const callsToday = syncMetalflowDailyCounter();
  if (callsToday >= ZERO_COST_METALFLOW_DAILY_LIMIT) {
    lastMetalflowStatus = 'RATE_LIMIT_REACHED';
    lastMetalflowError = `Zero-Cost daily MetalflowAPI budget exhausted (${callsToday}/${ZERO_COST_METALFLOW_DAILY_LIMIT} calls today). Preserving cached data until UTC midnight.`;
    return {
      ok: false,
      httpStatus: 429,
      data: {},
      errorCode: 'ZERO_COST_DAILY_LIMIT',
      errorMessage: lastMetalflowError,
    };
  }

  if (Date.now() < rateLimitedUntilEpochMs) {
    return {
      ok: false,
      httpStatus: 429,
      data: {},
      errorCode: 'RATE_LIMITED',
      errorMessage: 'MetalflowAPI rate-limit cooldown active. Serving cached data until next window.',
    };
  }

  const flight = (async (): Promise<UpstreamResult> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const buildHeaders = (mode: 'x-api-key' | 'bearer'): Record<string, string> =>
        mode === 'bearer'
          ? {
              Authorization: `Bearer ${apiKey}`,
              Accept: 'application/json',
            }
          : {
              'X-API-Key': apiKey,
              Accept: 'application/json',
            };

      const runSingleFetch = async (
        mode: 'x-api-key' | 'bearer'
      ): Promise<{ res: Response; payload: Record<string, unknown> }> => {
        syncMetalflowDailyCounter();
        appDailyCalls += 1;
        usageStats.totalUpstreamCalls += 1;
        usageStats.lastCallUtc = formatUtcHms(new Date());

        const response = await fetch(url.toString(), {
          method: 'GET',
          headers: buildHeaders(mode),
          signal: controller.signal,
        });

        let parsed: Record<string, unknown> = {};
        try {
          parsed = (await response.json()) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        return { res: response, payload: parsed };
      };

      const activeMode = preferredAuthHeaderMode;
      let { res, payload } = await runSingleFetch(activeMode);

      if (res.status === 401) {
        const alternateMode: 'x-api-key' | 'bearer' =
          activeMode === 'x-api-key' ? 'bearer' : 'x-api-key';
        const fallback = await runSingleFetch(alternateMode);
        if (fallback.res.ok || fallback.res.status !== 401) {
          preferredAuthHeaderMode = alternateMode;
          res = fallback.res;
          payload = fallback.payload;
        }
      }

      if (res.status === 429) {
        usageStats.rateLimitHits += 1;
        const retryHeader = Number(res.headers.get('retry-after'));
        const cooldownMs =
          Number.isFinite(retryHeader) && retryHeader > 0
            ? Math.min(300_000, Math.ceil(retryHeader) * 1000)
            : RATE_LIMIT_COOLDOWN_MS;
        rateLimitedUntilEpochMs = Date.now() + cooldownMs;
        lastMetalflowStatus = 'RATE_LIMIT_REACHED';
      }

      if (typeof payload.plan === 'string' && payload.plan.trim()) {
        detectedPlan = payload.plan.trim().toLowerCase();
        if (detectedPlan === 'free') {
          timeframeEndpointSupported = false;
          ohlcEndpointSupported = false;
        }
      }
      if (typeof payload.delay_seconds === 'number' && Number.isFinite(payload.delay_seconds)) {
        detectedDelaySeconds = payload.delay_seconds;
      }

      const errObj =
        payload.error && typeof payload.error === 'object'
          ? (payload.error as Record<string, unknown>)
          : null;

      if (!res.ok || errObj) {
        const errorCode =
          typeof errObj?.code === 'string'
            ? errObj.code
            : res.status === 401
              ? 'UNAUTHORIZED'
              : res.status === 403
                ? 'PLAN_RESTRICTED'
                : res.status === 429
                  ? 'RATE_LIMITED'
                  : `HTTP_${res.status}`;
        const rawMsg =
          typeof errObj?.message === 'string'
            ? errObj.message
            : typeof payload.message === 'string'
              ? payload.message
              : `MetalflowAPI returned HTTP ${res.status}.`;
        const cleanErr = sanitizeErrorText(rawMsg, apiKey);
        if (res.status === 401) {
          lastMetalflowStatus = 'AUTHENTICATION_FAILED';
          lastMetalflowError = cleanErr;
        } else if (res.status === 429) {
          lastMetalflowStatus = 'RATE_LIMIT_REACHED';
          lastMetalflowError = cleanErr;
        } else if (res.status !== 403) {
          lastMetalflowError = cleanErr;
        }
        return {
          ok: false,
          httpStatus: res.status,
          data: payload,
          errorCode,
          errorMessage: cleanErr,
        };
      }

      const okNow = Date.now();
      lastMetalflowStatus = 'CONNECTED';
      lastMetalflowSuccessEpochMs = okNow;
      lastMetalflowSuccessUtc = formatUtcHms(new Date(okNow));
      lastMetalflowError = null;

      return {
        ok: true,
        httpStatus: res.status,
        data: payload,
        errorCode: null,
        errorMessage: null,
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      const errMsg = isAbort
        ? 'MetalflowAPI request timed out after 15 seconds.'
        : sanitizeErrorText(
            err instanceof Error ? err.message : 'Unable to reach MetalflowAPI.',
            apiKey
          );
      lastMetalflowError = errMsg;
      if (lastMetalflowSuccessEpochMs === null) {
        lastMetalflowStatus = 'DISCONNECTED';
      }
      return {
        ok: false,
        httpStatus: isAbort ? 504 : 502,
        data: {},
        errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        errorMessage: errMsg,
      };
    } finally {
      clearTimeout(timeout);
      inFlightEndpointRequests.delete(dedupKey);
    }
  })();

  inFlightEndpointRequests.set(dedupKey, flight);
  return flight;
}

async function fetchLatestSpotQuote(
  cfg: MetalflowSymbolConfig,
  apiKey: string,
  forceRefresh: boolean
): Promise<{ quote: MetalflowSpotQuote | null; error: UpstreamResult | null; fromCache: boolean }> {
  const cached = latestQuoteCache.get(cfg.symbol);
  const now = Date.now();
  const ttl = forceRefresh ? MIN_FORCE_REFRESH_COOLDOWN_MS : getLatestTtlMs();

  if (cached && now - cached.fetchedAtEpochMillis < ttl) {
    usageStats.cacheHits += 1;
    return { quote: cached, error: null, fromCache: true };
  }

  const res = await callMetalflowEndpoint(
    '/latest',
    { metal: cfg.metal, currency: cfg.currency },
    apiKey
  );

  if (!res.ok) {
    return { quote: cached ?? null, error: res, fromCache: Boolean(cached) };
  }

  const price = Number(res.data.price);
  if (!Number.isFinite(price) || price <= 0) {
    return {
      quote: cached ?? null,
      error: {
        ok: false,
        httpStatus: 502,
        data: res.data,
        errorCode: 'INVALID_PAYLOAD',
        errorMessage: `MetalflowAPI returned an invalid spot price for ${cfg.symbol}.`,
      },
      fromCache: Boolean(cached),
    };
  }

  const toOptNum = (val: unknown): number | null => {
    const n = Number(val);
    return val !== undefined && val !== null && Number.isFinite(n) ? n : null;
  };

  const quote: MetalflowSpotQuote = {
    symbol: cfg.symbol,
    metal: String(res.data.metal ?? cfg.metal),
    currency: String(res.data.currency ?? cfg.currency),
    price,
    open24h: toOptNum(res.data.open_24h),
    high24h: toOptNum(res.data.high_24h),
    low24h: toOptNum(res.data.low_24h),
    change24h: toOptNum(res.data.change_24h),
    change24hPercent: toOptNum(res.data.change_24h_percent),
    timestamp: typeof res.data.timestamp === 'string' ? res.data.timestamp : new Date(now).toISOString(),
    delaySeconds: toOptNum(res.data.delay_seconds),
    plan: typeof res.data.plan === 'string' ? res.data.plan : detectedPlan,
    fetchedAtEpochMillis: now,
  };

  latestQuoteCache.set(cfg.symbol, quote);
  return { quote, error: null, fromCache: false };
}

export async function getMetalflowSpotQuote(
  rawSymbol: string,
  forceRefresh = false
): Promise<{ quote: MetalflowSpotQuote | null; error: string | null; fromCache: boolean }> {
  const symbol = rawSymbol.trim().toUpperCase();
  const cfg = METALFLOW_SYMBOL_MAP[symbol];
  if (!cfg) {
    return { quote: null, error: `${symbol} is not supported by MetalflowAPI.`, fromCache: false };
  }
  const { apiKey } = resolveMetalflowApiKey();
  if (!apiKey) {
    return {
      quote: null,
      error: 'METALFLOW_API_KEY (or metaflow secret) is not configured.',
      fromCache: false,
    };
  }
  const res = await fetchLatestSpotQuote(cfg, apiKey, forceRefresh);
  return {
    quote: res.quote,
    error: res.error?.errorMessage ?? null,
    fromCache: res.fromCache,
  };
}

function getOrCreateSymbolHistoryMap(symbol: string): Map<string, StoredDailyPoint> {
  let map = historicalDayStore.get(symbol);
  if (!map) {
    map = new Map<string, StoredDailyPoint>();
    historicalDayStore.set(symbol, map);
  }
  return map;
}

async function syncIncrementalDailyHistory(
  cfg: MetalflowSymbolConfig,
  apiKey: string
): Promise<{ note: string | null }> {
  const symbolHistory = getOrCreateSymbolHistoryMap(cfg.symbol);
  const todayUtc = toUtcDateString(new Date());
  const yesterdayUtc = shiftUtcDays(todayUtc, -1);

  const alreadySyncedDate = lastSyncedHistoricalDate.get(cfg.symbol);
  if (alreadySyncedDate && alreadySyncedDate >= yesterdayUtc && symbolHistory.size > 0) {
    usageStats.cacheHits += 1;
    return { note: null };
  }

  const startDate = alreadySyncedDate
    ? shiftUtcDays(alreadySyncedDate, 1)
    : shiftUtcDays(yesterdayUtc, -(HISTORY_LOOKBACK_DAYS - 1));

  let note: string | null = null;

  // 1. Prefer /timeframe (1 API call for entire missing date range; Starter+ plans)
  if (timeframeEndpointSupported !== false && startDate <= yesterdayUtc) {
    const tfRes = await callMetalflowEndpoint(
      '/timeframe',
      {
        metal: cfg.metal,
        currency: cfg.currency,
        start_date: startDate,
        end_date: yesterdayUtc,
      },
      apiKey
    );

    if (tfRes.ok && tfRes.data.rates && typeof tfRes.data.rates === 'object') {
      timeframeEndpointSupported = true;
      const rates = tfRes.data.rates as Record<string, unknown>;
      for (const [dateKey, rawPrice] of Object.entries(rates)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || dateKey >= todayUtc) continue;
        const p = Number(rawPrice);
        if (!Number.isFinite(p) || p <= 0) continue;
        const existing = symbolHistory.get(dateKey);
        if (!existing) {
          symbolHistory.set(dateKey, {
            date: dateKey,
            close: p,
            isOhlcTrue: false,
            isComplete: true,
          });
        }
      }
      lastSyncedHistoricalDate.set(cfg.symbol, yesterdayUtc);
    } else if (tfRes.httpStatus === 403 || tfRes.errorCode === 'PLAN_RESTRICTED') {
      timeframeEndpointSupported = false;
      note =
        'MetalflowAPI /timeframe requires Starter+ plan; loaded incremental daily closes via /historical/{date}.';
    } else if (tfRes.httpStatus === 429) {
      return { note: 'Rate limit reached while syncing historical daily series; using cached archive.' };
    }
  }

  // 2. Free-plan incremental fallback via /historical/{date} (permanent per-date cache, burst-safe pacing)
  if (timeframeEndpointSupported === false) {
    const missingDates: string[] = [];
    let cursor = yesterdayUtc;
    let guard = 0;
    while (missingDates.length < FREE_PLAN_HISTORICAL_WEEKDAYS && guard < 30) {
      if (isWeekdayUtc(cursor) && !symbolHistory.has(cursor)) {
        missingDates.push(cursor);
      }
      cursor = shiftUtcDays(cursor, -1);
      guard += 1;
    }

    // Stay strictly under Free-plan per-minute burst limit (5 req/min): fetch at most 3 missing dates per cycle
    const maxDatesThisCycle = detectedPlan === 'free' ? 3 : 5;
    const cycleDates = missingDates.slice(0, maxDatesThisCycle);
    let hitLimit = false;

    for (let i = 0; i < cycleDates.length; i++) {
      if (Date.now() < rateLimitedUntilEpochMs) {
        hitLimit = true;
        break;
      }
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 250));
      }
      const dateStr = cycleDates[i];
      const res = await callMetalflowEndpoint(
        `/historical/${dateStr}`,
        { metal: cfg.metal, currency: cfg.currency },
        apiKey
      );
      if (res.httpStatus === 429) {
        hitLimit = true;
        break;
      }
      if (res.ok) {
        const p = Number(res.data.price);
        const resolvedDate =
          typeof res.data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(res.data.date)
            ? res.data.date
            : dateStr;
        if (Number.isFinite(p) && p > 0 && resolvedDate < todayUtc && !symbolHistory.has(resolvedDate)) {
          symbolHistory.set(resolvedDate, {
            date: resolvedDate,
            close: p,
            isOhlcTrue: false,
            isComplete: true,
          });
        }
      }
    }

    if (hitLimit) {
      note = 'MetalflowAPI Free-plan rate limit reached during incremental backfill; cached days preserved.';
    } else if (missingDates.length <= maxDatesThisCycle && symbolHistory.size > 0) {
      lastSyncedHistoricalDate.set(cfg.symbol, yesterdayUtc);
    }
  }

  // 3. Optional Pro/Enterprise daily OHLC enrichment (permanently cached per date)
  const isProOrHigher = detectedPlan === 'pro' || detectedPlan === 'enterprise';
  if (isProOrHigher && ohlcEndpointSupported !== false && Date.now() >= rateLimitedUntilEpochMs) {
    const sortedDates = Array.from(symbolHistory.keys()).sort();
    const unEnrichedRecent = sortedDates
      .slice(-MAX_OHLC_ENRICH_PER_SYNC)
      .filter((d) => !symbolHistory.get(d)?.isOhlcTrue);

    for (const dateStr of unEnrichedRecent) {
      if (Date.now() < rateLimitedUntilEpochMs) break;
      const ohlcRes = await callMetalflowEndpoint(
        '/ohlc',
        { metal: cfg.metal, currency: cfg.currency, date: dateStr },
        apiKey
      );
      if (ohlcRes.httpStatus === 403 || ohlcRes.errorCode === 'PLAN_RESTRICTED') {
        ohlcEndpointSupported = false;
        break;
      }
      if (ohlcRes.httpStatus === 429) {
        break;
      }
      if (ohlcRes.ok) {
        ohlcEndpointSupported = true;
        const o = Number(ohlcRes.data.open);
        const h = Number(ohlcRes.data.high);
        const l = Number(ohlcRes.data.low);
        const c = Number(ohlcRes.data.close);
        if (Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l) && Number.isFinite(c) && c > 0) {
          symbolHistory.set(dateStr, {
            date: dateStr,
            open: o,
            high: h,
            low: l,
            close: c,
            isOhlcTrue: true,
            isComplete: true,
          });
        }
      }
    }
  }

  return { note };
}

function assembleDailyCandles(
  symbol: string,
  liveQuote: MetalflowSpotQuote
): {
  candles: MetalflowCandle[];
  dataGranularity: 'DAILY_OHLC' | 'DAILY_CLOSE_ONLY' | 'SPOT_ONLY';
  missingWeekdaysCount: number;
} {
  const symbolHistory = getOrCreateSymbolHistoryMap(symbol);
  const todayUtc = toUtcDateString(new Date());

  // Strict deduplication & chronological ordering
  const sortedHistory = Array.from(symbolHistory.values())
    .filter((pt) => pt.date < todayUtc)
    .sort((a, b) => a.date.localeCompare(b.date));

  // Count missing weekdays between earliest and latest completed dates (no fabrication)
  let missingWeekdaysCount = 0;
  if (sortedHistory.length >= 2) {
    const existingSet = new Set(sortedHistory.map((p) => p.date));
    let cursor = shiftUtcDays(sortedHistory[0].date, 1);
    const end = sortedHistory[sortedHistory.length - 1].date;
    let safety = 0;
    while (cursor < end && safety < 400) {
      if (isWeekdayUtc(cursor) && !existingSet.has(cursor)) {
        missingWeekdaysCount += 1;
      }
      cursor = shiftUtcDays(cursor, 1);
      safety += 1;
    }
  }

  const candles: MetalflowCandle[] = [];
  let trueOhlcCount = 0;

  for (let i = 0; i < sortedHistory.length; i++) {
    const pt = sortedHistory[i];
    const prevClose = i > 0 ? sortedHistory[i - 1].close : null;

    let open: number;
    let high: number;
    let low: number;
    const close = pt.close;

    if (pt.isOhlcTrue && pt.open !== undefined && pt.high !== undefined && pt.low !== undefined) {
      open = pt.open;
      high = pt.high;
      low = pt.low;
      trueOhlcCount += 1;
    } else {
      // Close-only daily point: derive body from actual prior close without fabricating artificial wicks
      open = prevClose ?? close;
      high = Math.max(open, close);
      low = Math.min(open, close);
    }

    candles.push({
      timestamp: Date.parse(`${pt.date}T00:00:00Z`),
      open,
      high,
      low,
      close,
      volume: 0, // MetalflowAPI does not supply volume
      previousClose: prevClose,
      datetimeUtc: `${pt.date} 00:00:00`,
      isComplete: true,
      isOhlcTrue: pt.isOhlcTrue,
    });
  }

  // Append live incomplete candle for current UTC session from /latest
  const prevCompletedClose = candles.length > 0 ? candles[candles.length - 1].close : null;
  const liveOpen = liveQuote.open24h ?? prevCompletedClose ?? liveQuote.price;
  const liveHigh = Math.max(liveQuote.high24h ?? liveQuote.price, liveOpen, liveQuote.price);
  const liveLow = Math.min(liveQuote.low24h ?? liveQuote.price, liveOpen, liveQuote.price);
  const liveTimestampMs = parseIsoToMs(liveQuote.timestamp);

  // Deduplicate if latest timestamp falls on same day key
  const liveDatetimeStr = liveQuote.timestamp.replace('T', ' ').replace('Z', '').slice(0, 19);
  candles.push({
    timestamp: liveTimestampMs,
    open: liveOpen,
    high: liveHigh,
    low: liveLow,
    close: liveQuote.price,
    volume: 0,
    previousClose: prevCompletedClose ?? liveQuote.open24h ?? null,
    datetimeUtc: liveDatetimeStr,
    isComplete: false,
    isOhlcTrue: liveQuote.high24h !== null && liveQuote.low24h !== null && liveQuote.open24h !== null,
  });

  const dataGranularity: 'DAILY_OHLC' | 'DAILY_CLOSE_ONLY' | 'SPOT_ONLY' =
    candles.length <= 1
      ? 'SPOT_ONLY'
      : trueOhlcCount > 0
        ? 'DAILY_OHLC'
        : 'DAILY_CLOSE_ONLY';

  return { candles, dataGranularity, missingWeekdaysCount };
}

export async function getMetalflowMarketData(
  rawSymbol: string,
  rawInterval: string,
  forceRefresh: boolean
): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
  const symbol = rawSymbol.trim().toUpperCase();
  const interval = rawInterval.trim();

  const cfg = METALFLOW_SYMBOL_MAP[symbol];
  if (!cfg) {
    return {
      httpStatus: 200,
      body: {
        status: 'UNSUPPORTED_SYMBOL',
        provider: 'MetalflowAPI',
        symbol,
        interval,
        candles: [],
        supportedSymbols: Object.keys(METALFLOW_SYMBOL_MAP),
        supportedIntervals: Array.from(METALFLOW_SUPPORTED_INTERVALS),
        apiUsage: getApiUsageMetrics(),
        errorMessage: `MetalflowAPI is a precious metals API supporting XAU/USD, XAG/USD, XPT/USD, and XPD/USD only (${symbol} is not provided by MetalflowAPI).`,
      },
    };
  }

  if (!ALL_KNOWN_INTERVALS.has(interval)) {
    return {
      httpStatus: 400,
      body: {
        status: 'ERROR',
        provider: 'MetalflowAPI',
        symbol,
        interval,
        candles: [],
        apiUsage: getApiUsageMetrics(),
        errorMessage: `Unrecognized chart interval: ${interval}.`,
      },
    };
  }

  const { apiKey } = resolveMetalflowApiKey();
  if (!apiKey) {
    return {
      httpStatus: 200,
      body: {
        status: 'MISSING_KEY',
        provider: 'MetalflowAPI',
        symbol,
        interval,
        candles: [],
        apiUsage: getApiUsageMetrics(),
        errorMessage: 'The metaflow secret (MetalflowAPI key) must be configured in server environment secrets.',
      },
    };
  }

  const dedupKey = `${symbol}_${interval}_${forceRefresh ? 'force' : 'normal'}`;
  const existingReq = inFlightMarketDataRequests.get(dedupKey);
  if (existingReq) {
    usageStats.dedupedCalls += 1;
    const body = await existingReq;
    return { httpStatus: 200, body };
  }

  const work = (async (): Promise<Record<string, unknown>> => {
    // 1. Always fetch/use cached live spot quote first
    const { quote, error: latestError, fromCache } = await fetchLatestSpotQuote(cfg, apiKey, forceRefresh);

    if (!quote) {
      const status =
        latestError?.httpStatus === 401
          ? 'MISSING_KEY'
          : latestError?.httpStatus === 429
            ? 'RATE_LIMITED'
            : 'ERROR';
      return {
        status,
        provider: 'MetalflowAPI',
        symbol,
        interval,
        candles: [],
        apiUsage: getApiUsageMetrics(),
        errorMessage: latestError?.errorMessage ?? 'Unable to retrieve live spot price from MetalflowAPI.',
      };
    }

    // 2. Honest handling of intraday intervals (MetalflowAPI only supplies daily historical data)
    if (!METALFLOW_SUPPORTED_INTERVALS.has(interval)) {
      const now = new Date();
      return {
        status: 'UNSUPPORTED_TIMEFRAME',
        provider: 'MetalflowAPI',
        symbol,
        interval,
        candles: [],
        spotQuote: quote,
        supportedIntervals: Array.from(METALFLOW_SUPPORTED_INTERVALS),
        meta: {
          currencyBase: cfg.baseName,
          currencyQuote: cfg.quoteName,
          instrumentType: cfg.instrumentType,
          planTier: quote.plan ?? detectedPlan,
          delaySeconds: quote.delaySeconds ?? detectedDelaySeconds,
          dataGranularity: 'SPOT_ONLY',
          missingWeekdaysCount: 0,
          hasReliableVolume: false,
          bidAskAvailable: false,
        },
        fetchedAtUtc: formatUtcHms(now),
        fetchedAtEpochMillis: now.getTime(),
        apiUsage: getApiUsageMetrics(),
        errorMessage: `MetalflowAPI does not provide ${interval} intraday OHLC candlesticks (only live spot quotes and Daily 1D historical data are supported). Intraday candles are never fabricated — switch to 1D for real MetalflowAPI historical candles.`,
      };
    }

    // 3. Daily (1day): Sync incremental historical archive & assemble chronological candles
    const { note } = await syncIncrementalDailyHistory(cfg, apiKey);
    const { candles, dataGranularity, missingWeekdaysCount } = assembleDailyCandles(symbol, quote);
    const now = new Date();

    const feedStatus =
      latestError?.httpStatus === 429
        ? 'RATE_LIMITED'
        : fromCache && latestError
          ? 'CACHED'
          : 'LIVE';

    return {
      status: feedStatus,
      provider: 'MetalflowAPI',
      symbol,
      interval: '1day',
      candles,
      spotQuote: quote,
      supportedIntervals: Array.from(METALFLOW_SUPPORTED_INTERVALS),
      meta: {
        currencyBase: cfg.baseName,
        currencyQuote: cfg.quoteName,
        instrumentType: cfg.instrumentType,
        planTier: quote.plan ?? detectedPlan,
        delaySeconds: quote.delaySeconds ?? detectedDelaySeconds,
        dataGranularity,
        missingWeekdaysCount,
        hasReliableVolume: false,
        bidAskAvailable: false,
        historyNote: note,
      },
      fetchedAtUtc: formatUtcHms(now),
      fetchedAtEpochMillis: now.getTime(),
      apiUsage: getApiUsageMetrics(),
      errorMessage: latestError ? latestError.errorMessage : null,
    };
  })();

  inFlightMarketDataRequests.set(dedupKey, work);
  try {
    const body = await work;
    return { httpStatus: 200, body };
  } finally {
    inFlightMarketDataRequests.delete(dedupKey);
  }
}

export async function runMetalflowConnectionTests(): Promise<Record<string, unknown>> {
  const { apiKey, keySource } = resolveMetalflowApiKey();

  if (!apiKey) {
    return {
      provider: 'MetalflowAPI',
      baseUrl: METALFLOW_BASE_URL,
      overallPass: false,
      tests: {
        keyConfigured: {
          passed: false,
          detail: 'The metaflow secret is not configured in server environment secrets.',
        },
        authentication: { passed: false, detail: 'Skipped — missing API key.' },
        liveGoldSpot: { passed: false, detail: 'Skipped — missing API key.' },
        historicalDaily: { passed: false, detail: 'Skipped — missing API key.' },
        dailyOhlc: { passed: false, detail: 'Skipped — missing API key.' },
        intradayCandles: {
          passed: false,
          supported: false,
          detail:
            'MetalflowAPI OpenAPI spec exposes daily historical endpoints only (/latest, /historical/{date}, /timeframe, /ohlc). H4/H1/M30/M15/M5 candles are not supported.',
        },
      },
      apiUsage: getApiUsageMetrics(),
    };
  }

  // Test 1: Key configured
  const keyConfigured = {
    passed: true,
    detail: `Server secret loaded via ${keySource} (never exposed to browser).`,
  };

  // Test 2: Live Gold Spot via /latest?metal=XAU&currency=USD (also verifies X-API-Key & detects plan in 1 call, or 0 if cached)
  const latestRes = await fetchLatestSpotQuote(METALFLOW_SYMBOL_MAP['XAU/USD'], apiKey, false);
  const liveGoldSpot = {
    passed: Boolean(latestRes.quote),
    price: latestRes.quote?.price ?? null,
    open24h: latestRes.quote?.open24h ?? null,
    high24h: latestRes.quote?.high24h ?? null,
    low24h: latestRes.quote?.low24h ?? null,
    timestamp: latestRes.quote?.timestamp ?? null,
    plan: latestRes.quote?.plan ?? detectedPlan,
    delaySeconds: latestRes.quote?.delaySeconds ?? detectedDelaySeconds,
    fromCache: latestRes.fromCache,
    detail: latestRes.quote
      ? `Live XAU/USD = $${latestRes.quote.price.toFixed(2)} (plan: ${latestRes.quote.plan ?? 'unknown'}, delay: ${latestRes.quote.delaySeconds ?? 'n/a'}s${latestRes.fromCache ? ', cached' : ''}).`
      : latestRes.error?.errorMessage ?? 'Failed to fetch XAU/USD spot price.',
  };

  // Test 3: Auth & Supported Metals via /symbols (cached permanently once retrieved to conserve Free-plan quota)
  let authentication: Record<string, unknown>;
  if (cachedSymbolsList && cachedSymbolsList.length > 0) {
    usageStats.cacheHits += 1;
    authentication = {
      passed: true,
      httpStatus: 200,
      fromCache: true,
      detail: `Authenticated via X-API-Key (${cachedSymbolsList.length} metals verified by /symbols: ${cachedSymbolsList.join(', ')}).`,
    };
  } else if (latestRes.quote) {
    const symbolsRes = await callMetalflowEndpoint('/symbols', {}, apiKey);
    const metalsList = Array.isArray(symbolsRes.data.metals)
      ? symbolsRes.data.metals.map((m) => String(m))
      : [];
    if (symbolsRes.ok && metalsList.length > 0) {
      cachedSymbolsList = metalsList;
    }
    authentication = {
      passed: symbolsRes.ok || Boolean(latestRes.quote),
      httpStatus: symbolsRes.ok ? symbolsRes.httpStatus : 200,
      detail: symbolsRes.ok
        ? `Authenticated via X-API-Key (${metalsList.length} metals returned by /symbols).`
        : `Authenticated via X-API-Key on /latest (/symbols note: ${symbolsRes.errorMessage ?? 'rate limited'}).`,
    };
  } else {
    const symbolsRes = await callMetalflowEndpoint('/symbols', {}, apiKey);
    const metalsList = Array.isArray(symbolsRes.data.metals)
      ? symbolsRes.data.metals.map((m) => String(m))
      : [];
    if (symbolsRes.ok && metalsList.length > 0) {
      cachedSymbolsList = metalsList;
    }
    authentication = {
      passed: symbolsRes.ok,
      httpStatus: symbolsRes.httpStatus,
      detail: symbolsRes.ok
        ? `Authenticated via X-API-Key (${metalsList.length} metals returned by /symbols).`
        : symbolsRes.errorMessage ?? latestRes.error?.errorMessage ?? 'Authentication failed.',
    };
  }

  // Test 4: Historical Daily via cached archive, /timeframe (Starter+), or /historical/yesterday (Free)
  const yesterday = shiftUtcDays(toUtcDateString(new Date()), -1);
  const weekAgo = shiftUtcDays(yesterday, -7);
  const existingXauHistory = historicalDayStore.get('XAU/USD');
  let historicalDaily: Record<string, unknown>;

  if (existingXauHistory && existingXauHistory.size > 0) {
    usageStats.cacheHits += 1;
    const latestCachedDate = Array.from(existingXauHistory.keys()).sort().slice(-1)[0];
    const pt = existingXauHistory.get(latestCachedDate);
    historicalDaily = {
      passed: true,
      endpoint: detectedPlan === 'free' ? '/historical/{date}' : '/timeframe',
      fromCache: true,
      timeframeRestricted: timeframeEndpointSupported === false,
      cachedDays: existingXauHistory.size,
      price: pt?.close ?? null,
      date: latestCachedDate,
      detail: `Operational (${existingXauHistory.size} daily closes cached in permanent archive; latest ${latestCachedDate}: $${pt?.close.toFixed(2) ?? 'n/a'}).`,
    };
  } else if (timeframeEndpointSupported !== false && detectedPlan !== 'free') {
    const tfRes = await callMetalflowEndpoint(
      '/timeframe',
      { metal: 'XAU', currency: 'USD', start_date: weekAgo, end_date: yesterday },
      apiKey
    );
    if (tfRes.ok) {
      timeframeEndpointSupported = true;
      const points = Number(tfRes.data.points ?? Object.keys((tfRes.data.rates as object) || {}).length);
      historicalDaily = {
        passed: true,
        endpoint: '/timeframe',
        points,
        detail: `Retrieved ${points} daily closing prices (${weekAgo} to ${yesterday}) via /timeframe.`,
      };
    } else {
      if (tfRes.httpStatus === 403 || tfRes.errorCode === 'PLAN_RESTRICTED') {
        timeframeEndpointSupported = false;
      }
      const histRes = await callMetalflowEndpoint(
        '/historical/yesterday',
        { metal: 'XAU', currency: 'USD' },
        apiKey
      );
      historicalDaily = {
        passed: histRes.ok,
        endpoint: '/historical/yesterday',
        timeframeRestricted: tfRes.httpStatus === 403,
        price: histRes.ok ? Number(histRes.data.price) : null,
        date: histRes.ok ? histRes.data.date : null,
        detail: histRes.ok
          ? `/timeframe restricted on current plan (${tfRes.httpStatus}); verified daily history via /historical/yesterday ($${Number(histRes.data.price).toFixed(2)} on ${histRes.data.date}).`
          : histRes.errorMessage ?? tfRes.errorMessage ?? 'Historical daily query failed.',
      };
    }
  } else {
    const histRes = await callMetalflowEndpoint(
      '/historical/yesterday',
      { metal: 'XAU', currency: 'USD' },
      apiKey
    );
    if (histRes.ok) {
      const p = Number(histRes.data.price);
      const d = typeof histRes.data.date === 'string' ? histRes.data.date : yesterday;
      if (Number.isFinite(p) && p > 0) {
        getOrCreateSymbolHistoryMap('XAU/USD').set(d, {
          date: d,
          close: p,
          isOhlcTrue: false,
          isComplete: true,
        });
      }
    }
    historicalDaily = {
      passed: histRes.ok,
      endpoint: '/historical/yesterday',
      timeframeRestricted: true,
      price: histRes.ok ? Number(histRes.data.price) : null,
      date: histRes.ok ? histRes.data.date : null,
      detail: histRes.ok
        ? `Free plan: /timeframe requires Starter+; verified daily history via /historical/yesterday ($${Number(histRes.data.price).toFixed(2)} on ${histRes.data.date}).`
        : histRes.errorMessage ?? 'Historical daily query failed.',
    };
  }

  // Test 5: Daily OHLC capability check via /ohlc (skip burning a call on known Free plan)
  let dailyOhlc: Record<string, unknown>;
  if (detectedPlan === 'free' || ohlcEndpointSupported === false) {
    dailyOhlc = {
      passed: false,
      httpStatus: 403,
      planRestricted: true,
      detail:
        'Daily /ohlc requires MetalflowAPI Pro+ plan (Free plan uses /historical/{date} daily closes + live 24h OHLC from /latest).',
    };
  } else {
    const ohlcRes = await callMetalflowEndpoint(
      '/ohlc',
      { metal: 'XAU', currency: 'USD', date: yesterday },
      apiKey
    );
    if (ohlcRes.httpStatus === 403 || ohlcRes.errorCode === 'PLAN_RESTRICTED') {
      ohlcEndpointSupported = false;
    } else if (ohlcRes.ok) {
      ohlcEndpointSupported = true;
    }
    dailyOhlc = {
      passed: ohlcRes.ok,
      httpStatus: ohlcRes.httpStatus,
      planRestricted: ohlcRes.httpStatus === 403,
      detail: ohlcRes.ok
        ? `Daily OHLC available for ${yesterday} (O:${ohlcRes.data.open} H:${ohlcRes.data.high} L:${ohlcRes.data.low} C:${ohlcRes.data.close}).`
        : ohlcRes.httpStatus === 403
          ? 'Daily /ohlc requires MetalflowAPI Pro+ plan (current plan uses daily closes + live 24h OHLC from /latest).'
          : ohlcRes.errorMessage ?? 'Daily /ohlc check failed.',
    };
  }

  return {
    provider: 'MetalflowAPI',
    baseUrl: METALFLOW_BASE_URL,
    overallPass: Boolean(keyConfigured.passed && authentication.passed && liveGoldSpot.passed),
    tests: {
      keyConfigured,
      authentication,
      liveGoldSpot,
      historicalDaily,
      dailyOhlc,
      intradayCandles: {
        passed: false,
        supported: false,
        detail:
          'MetalflowAPI does not offer H4, H1, M30, M15, or M5 intraday OHLC endpoints (Daily 1D history + /latest spot only).',
      },
    },
    apiUsage: getApiUsageMetrics(),
  };
}

export interface ProviderDiagnosticProbeResult {
  provider: 'MetalflowAPI';
  endpointTested: string;
  authHeaderUsed: 'X-API-Key' | 'Authorization: Bearer';
  keyConfigured: boolean;
  keySource: string | null;
  httpStatus: number;
  ok: boolean;
  latencyMs: number;
  fromCache: boolean;
  spotPrice: number | null;
  plan: string | null;
  statusLabel: MetalflowHealthStatus;
  detail: string;
  testedAtUtc: string;
}

export async function probeMetalflowDiagnostic(forceUpstream = false): Promise<ProviderDiagnosticProbeResult> {
  const startMs = Date.now();
  const { apiKey, keySource } = resolveMetalflowApiKey();
  const activeHeaderLabel = (): 'X-API-Key' | 'Authorization: Bearer' =>
    preferredAuthHeaderMode === 'bearer' ? 'Authorization: Bearer' : 'X-API-Key';

  if (!apiKey) {
    const latencyMs = Date.now() - startMs;
    console.warn(
      `[ProviderDiagnostic] MetalflowAPI | keyConfigured=false | status=401 | latency=${latencyMs}ms | detail=Missing Metaflow / METALFLOW_API_KEY secret`
    );
    return {
      provider: 'MetalflowAPI',
      endpointTested: 'https://metalflowapi.com/api/v1/latest?metal=XAU&currency=USD',
      authHeaderUsed: activeHeaderLabel(),
      keyConfigured: false,
      keySource: null,
      httpStatus: 401,
      ok: false,
      latencyMs,
      fromCache: false,
      spotPrice: null,
      plan: detectedPlan,
      statusLabel: 'AUTHENTICATION_FAILED',
      detail: 'MetalflowAPI key is not configured in server secrets.',
      testedAtUtc: new Date().toISOString(),
    };
  }

  const cfg = METALFLOW_SYMBOL_MAP['XAU/USD'];
  const cached = latestQuoteCache.get('XAU/USD');

  if (forceUpstream && Date.now() >= rateLimitedUntilEpochMs) {
    const res = await callMetalflowEndpoint(
      '/latest',
      { metal: cfg.metal, currency: cfg.currency },
      apiKey
    );
    const latencyMs = Date.now() - startMs;
    const price = Number(res.data.price);
    if (res.ok && Number.isFinite(price) && price > 0) {
      const toOptNum = (val: unknown): number | null => {
        const n = Number(val);
        return val !== undefined && val !== null && Number.isFinite(n) ? n : null;
      };
      latestQuoteCache.set('XAU/USD', {
        symbol: cfg.symbol,
        metal: String(res.data.metal ?? cfg.metal),
        currency: String(res.data.currency ?? cfg.currency),
        price,
        open24h: toOptNum(res.data.open_24h),
        high24h: toOptNum(res.data.high_24h),
        low24h: toOptNum(res.data.low_24h),
        change24h: toOptNum(res.data.change_24h),
        change24hPercent: toOptNum(res.data.change_24h_percent),
        timestamp: typeof res.data.timestamp === 'string' ? res.data.timestamp : new Date().toISOString(),
        delaySeconds: toOptNum(res.data.delay_seconds),
        plan: typeof res.data.plan === 'string' ? res.data.plan : detectedPlan,
        fetchedAtEpochMillis: Date.now(),
      });
    }

    const headerUsed = activeHeaderLabel();
    const snap = getMetalflowProviderSnapshot();
    const detail = res.ok
      ? `HTTP ${res.httpStatus} OK via ${headerUsed} (${keySource}) — XAU/USD = $${Number.isFinite(price) ? price.toFixed(2) : 'n/a'}`
      : `HTTP ${res.httpStatus} via ${headerUsed} (${keySource}) — ${res.errorMessage ?? 'Upstream error'}`;

    console.info(
      `[ProviderDiagnostic] MetalflowAPI | secret=${keySource} | status=${res.httpStatus} | latency=${latencyMs}ms | ok=${res.ok} | detail=${detail}`
    );

    return {
      provider: 'MetalflowAPI',
      endpointTested: 'https://metalflowapi.com/api/v1/latest?metal=XAU&currency=USD',
      authHeaderUsed: headerUsed,
      keyConfigured: true,
      keySource,
      httpStatus: res.httpStatus,
      ok: res.ok,
      latencyMs,
      fromCache: false,
      spotPrice: Number.isFinite(price) && price > 0 ? price : cached?.price ?? null,
      plan: detectedPlan,
      statusLabel: snap.status,
      detail,
      testedAtUtc: new Date().toISOString(),
    };
  }

  const latestRes = await fetchLatestSpotQuote(cfg, apiKey, false);
  const latencyMs = Date.now() - startMs;
  const httpStatus = latestRes.error
    ? latestRes.error.httpStatus
    : latestRes.quote
      ? 200
      : 502;
  const headerUsed = activeHeaderLabel();
  const snap = getMetalflowProviderSnapshot();
  const detail = latestRes.quote
    ? `HTTP ${httpStatus} OK via ${headerUsed} (${keySource})${latestRes.fromCache ? ' [cache]' : ''} — XAU/USD = $${latestRes.quote.price.toFixed(2)}`
    : `HTTP ${httpStatus} via ${headerUsed} (${keySource}) — ${latestRes.error?.errorMessage ?? 'Unavailable'}`;

  console.info(
    `[ProviderDiagnostic] MetalflowAPI | secret=${keySource} | status=${httpStatus} | latency=${latencyMs}ms | fromCache=${latestRes.fromCache} | detail=${detail}`
  );

  return {
    provider: 'MetalflowAPI',
    endpointTested: 'https://metalflowapi.com/api/v1/latest?metal=XAU&currency=USD',
    authHeaderUsed: headerUsed,
    keyConfigured: true,
    keySource,
    httpStatus,
    ok: Boolean(latestRes.quote),
    latencyMs,
    fromCache: latestRes.fromCache,
    spotPrice: latestRes.quote?.price ?? null,
    plan: detectedPlan,
    statusLabel: snap.status,
    detail,
    testedAtUtc: new Date().toISOString(),
  };
}

