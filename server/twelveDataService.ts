import {
  TWELVE_DATA_MISSING_KEY_MESSAGE,
  TWELVE_DATA_REPLACE_KEY_INSTRUCTIONS,
  TWELVE_DATA_REST_BASE_URL,
  TWELVE_DATA_SECRET_NAME,
  TWELVE_DATA_WEBSOCKET_SUSPENDED,
  TWELVE_DATA_WS_URL_REDACTED,
  getTwelveDataApiKey,
  getTwelveDataRestHeaders,
  getTwelveDataWsUrl,
  redactTwelveDataSecret,
  validateTwelveDataEnvironment,
  type TwelveDataEnvValidation,
} from './twelveDataConfig.ts';

const TWELVE_DATA_BASE_URL = TWELVE_DATA_REST_BASE_URL;

export type ProviderHealthStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'LIMITED_ACCESS'
  | 'RATE_LIMIT_REACHED'
  | 'AUTHENTICATION_FAILED'
  | 'DATA_UNAVAILABLE';

export interface TwelveDataCandle {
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
  provider: 'Twelve Data';
}

export interface TwelveDataUsageMetrics {
  provider: 'Twelve Data';
  plan: string | null;
  totalUpstreamCalls: number;
  cacheHits: number;
  dedupedCalls: number;
  rateLimitHits: number;
  cachedSeriesCount: number;
  cachedCandlesTotal: number;
  creditsUsedToday: number | null;
  creditsLimitPerMinute: number | null;
  creditsLimitPerDay: number | null;
  headerCreditsUsed: number | null;
  headerCreditsLeft: number | null;
  headerObservedAtUtc: string | null;
  appCallsLastMinute: number;
  appMinuteLimit: number;
  appCallsToday: number;
  appDailyLimit: number;
  quotaExhausted: boolean;
  warningActive: boolean;
  zeroCostMode: boolean;
  externalUsageCaveat: string;
  lastCallUtc: string | null;
}

export interface TwelveDataProviderSnapshot {
  provider: 'Twelve Data';
  status: ProviderHealthStatus;
  keyConfigured: boolean;
  availableTimeframes: string[];
  restrictedTimeframes: Record<string, string>;
  lastSuccessfulUpdateUtc: string | null;
  lastSuccessfulUpdateEpochMs: number | null;
  dataFreshnessSeconds: number | null;
  delaySeconds: number | null;
  subscriptionRestrictions: string | null;
  errorMessage: string | null;
  websocketSuspended: boolean;
  apiUsage: TwelveDataUsageMetrics;
}

interface CachedTwelveSeries {
  symbol: string;
  interval: string;
  candles: TwelveDataCandle[];
  fetchedAtEpochMs: number;
  fetchedAtUtc: string;
  currencyBase: string;
  currencyQuote: string;
  instrumentType: string;
  exchange: string | null;
  exchangeTimezone: string | null;
  rawLatestDatetime: string | null;
  hasReliableVolume: boolean;
}

export type TwelveDataDiagnosticErrorCategory =
  | 'HTTP_AUTH_FAILURE'
  | 'UNSUPPORTED_SYMBOL'
  | 'SUBSCRIPTION_RESTRICTION'
  | 'INSUFFICIENT_API_CREDITS'
  | 'RATE_LIMIT_EXCEEDED'
  | 'INVALID_TIMEFRAME'
  | 'EMPTY_RESPONSE'
  | 'NETWORK_FAILURE'
  | 'BACKEND_PARSING_ERROR';

export type TwelveDataEndpointCategory =
  | 'TIME_SERIES'
  | 'PRICE'
  | 'QUOTE'
  | 'SYMBOL_SEARCH'
  | 'AUTH_CHECK'
  | 'API_USAGE';

export interface TwelveDataRequestLogEntry {
  requestId: string;
  symbol: string | null;
  timeframe: string | null;
  endpointCategory: TwelveDataEndpointCategory;
  httpStatus: number | null;
  providerResponseStatus: string;
  returnedCandleCount: number;
  dataTimestamp: string | null;
  cacheStatus: 'HIT' | 'MISS' | 'STALE_FALLBACK' | 'DEDUPED';
  creditsUsed: number | null;
  creditsLeft: number | null;
  appCallsLastMinute: number;
  appCallsToday: number;
  diagnosticErrorCategory: TwelveDataDiagnosticErrorCategory | null;
  errorMessage: string | null;
  latencyMs: number;
  loggedAtUtc: string;
}

interface TwelveUpstreamResult {
  ok: boolean;
  requestId: string;
  httpStatus: number;
  apiCode: number | null;
  providerResponseStatus: string;
  latencyMs: number;
  data: Record<string, unknown>;
  errorCategory:
    | 'AUTHENTICATION_FAILED'
    | 'LIMITED_ACCESS'
    | 'RATE_LIMIT_REACHED'
    | 'DATA_UNAVAILABLE'
    | 'DISCONNECTED'
    | null;
  diagnosticErrorCategory: TwelveDataDiagnosticErrorCategory | null;
  errorMessage: string | null;
  retryAfterSeconds: number | null;
}

export const TWELVE_DATA_INTERVAL_MINUTES: Record<string, number> = {
  '1min': 1,
  '5min': 5,
  '15min': 15,
  '30min': 30,
  '1h': 60,
  '4h': 240,
  '1day': 1440,
  '1week': 10080,
};

export const TWELVE_DATA_INTERVAL_TTL_MS: Record<string, number> = {
  '1min': 45_000,
  '5min': 90_000,
  '15min': 180_000,
  '30min': 240_000,
  '1h': 300_000,
  '4h': 420_000,
  '1day': 600_000,
  '1week': 900_000,
};

const INTERVAL_TO_CODE: Record<string, string> = {
  '1min': 'M1',
  '5min': 'M5',
  '15min': 'M15',
  '30min': 'M30',
  '1h': 'H1',
  '4h': 'H4',
  '1day': 'D1',
  '1week': 'W1',
};

const REQUEST_TIMEOUT_MS = 15_000;
const MIN_FORCE_REFRESH_COOLDOWN_MS = 15_000;
const DEFAULT_INITIAL_OUTPUTSIZE = 120;
const INCREMENTAL_OUTPUTSIZE = 14;
const MAX_CACHED_BARS_PER_SERIES = 15_000;
const MAX_DEEP_FETCH_OUTPUTSIZE = 5_000;
const MAX_PAGINATED_HISTORY_BARS = 15_000;
const MAX_PAGINATED_HISTORY_PAGES = 3;

const seriesCache = new Map<string, CachedTwelveSeries>();
const inFlightEndpointRequests = new Map<string, Promise<TwelveUpstreamResult>>();
const inFlightSeriesRequests = new Map<string, Promise<TwelveSeriesFetchOutcome>>();
const verifiedTimeframes = new Set<string>();
const restrictedTimeframes = new Map<string, string>();

const APP_BASIC_MINUTE_LIMIT = 8;
const APP_BASIC_DAILY_LIMIT = 800;
const WATCHLIST_RESERVE_MIN_HEADROOM = 2; // Reserve at least 2 credits/min for active chart & auth
const EXTERNAL_USAGE_CAVEAT =
  'Local counts track requests initiated by this application only; external API usage on the same Twelve Data account may also affect remaining quota.';

const appMinuteRequestTimestamps: number[] = [];
let appDailyUtcDate = new Date().toISOString().slice(0, 10);
let appDailyRequestCount = 0;

let headerCreditsUsed: number | null = null;
let headerCreditsLeft: number | null = null;
let headerObservedAtUtc: string | null = null;
let headerObservedAtEpochMs: number | null = null;

let rateLimitedUntilEpochMs = 0;
let lastStatus: ProviderHealthStatus = 'DISCONNECTED';
let lastSuccessfulUpdateUtc: string | null = null;
let lastSuccessfulUpdateEpochMs: number | null = null;
let lastErrorMessage: string | null = null;
let subscriptionRestrictionNote: string | null = null;
let detectedPlan: string | null = 'Basic (Free • 8 credits/min, 800/day)';
let creditsUsedToday: number | null = null;
let creditsLimitPerMinute: number | null = APP_BASIC_MINUTE_LIMIT;
let creditsLimitPerDay: number | null = APP_BASIC_DAILY_LIMIT;

let restAuthenticated: boolean | null = null;
let lastRestAuthResult: TwelveDataRestAuthResult | null = null;
let lastSuccessfulRequestRecord: {
  endpoint: string;
  symbol: string | null;
  httpStatus: number;
  latencyMs: number;
  atUtc: string;
} | null = null;
let lastErrorRecord: {
  category: string;
  httpStatus: number | null;
  message: string;
  endpoint: string;
  symbol: string | null;
  atUtc: string;
} | null = null;

const usageStats = {
  totalUpstreamCalls: 0,
  cacheHits: 0,
  dedupedCalls: 0,
  rateLimitHits: 0,
  lastCallUtc: null as string | null,
};

const MAX_REQUEST_LOG_HISTORY = 40;
let requestLogSeq = 0;
const recentRequestLogs: TwelveDataRequestLogEntry[] = [];

function createTwelveRequestId(prefix = 'td'): string {
  requestLogSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${String(requestLogSeq).padStart(4, '0')}`;
}

function recordStructuredRequestLog(params: {
  requestId?: string;
  symbol: string | null;
  timeframe: string | null;
  endpointCategory: TwelveDataEndpointCategory;
  httpStatus: number | null;
  providerResponseStatus: string;
  returnedCandleCount: number;
  dataTimestamp: string | null;
  cacheStatus: 'HIT' | 'MISS' | 'STALE_FALLBACK' | 'DEDUPED';
  diagnosticErrorCategory: TwelveDataDiagnosticErrorCategory | null;
  errorMessage: string | null;
  latencyMs: number;
}): TwelveDataRequestLogEntry {
  const { minuteCalls, dailyCalls } = pruneAndCountAppCalls();
  const safeMsg = params.errorMessage
    ? redactTwelveDataSecret(params.errorMessage, getTwelveDataApiKey() ?? undefined)
    : null;

  const entry: TwelveDataRequestLogEntry = {
    requestId: params.requestId ?? createTwelveRequestId(),
    symbol: params.symbol,
    timeframe: params.timeframe,
    endpointCategory: params.endpointCategory,
    httpStatus: params.httpStatus,
    providerResponseStatus: params.providerResponseStatus,
    returnedCandleCount: params.returnedCandleCount,
    dataTimestamp: params.dataTimestamp,
    cacheStatus: params.cacheStatus,
    creditsUsed: headerCreditsUsed,
    creditsLeft: headerCreditsLeft,
    appCallsLastMinute: minuteCalls,
    appCallsToday: dailyCalls,
    diagnosticErrorCategory: params.diagnosticErrorCategory,
    errorMessage: safeMsg,
    latencyMs: params.latencyMs,
    loggedAtUtc: new Date().toISOString(),
  };

  recentRequestLogs.unshift(entry);
  if (recentRequestLogs.length > MAX_REQUEST_LOG_HISTORY) {
    recentRequestLogs.length = MAX_REQUEST_LOG_HISTORY;
  }

  const logLine =
    `[TwelveDataREST] reqId=${entry.requestId} | symbol=${entry.symbol ?? 'n/a'} | tf=${entry.timeframe ?? 'SPOT'} | ` +
    `endpoint=${entry.endpointCategory} | http=${entry.httpStatus ?? 'n/a'} | providerStatus=${entry.providerResponseStatus} | ` +
    `candles=${entry.returnedCandleCount} | dataTs=${entry.dataTimestamp ?? 'n/a'} | cache=${entry.cacheStatus} | ` +
    `credits=${entry.creditsUsed ?? '?'}/${entry.creditsLeft ?? '?'}left (app ${entry.appCallsLastMinute}/min, ${entry.appCallsToday}/day)` +
    (entry.diagnosticErrorCategory ? ` | errCategory=${entry.diagnosticErrorCategory}` : '') +
    (entry.errorMessage ? ` | error="${entry.errorMessage}"` : '') +
    ` | latency=${entry.latencyMs}ms`;

  if (entry.diagnosticErrorCategory) {
    console.warn(logLine);
  } else {
    console.info(logLine);
  }

  return entry;
}

export function getTwelveDataRecentRequestLogs(limit = 20): TwelveDataRequestLogEntry[] {
  return recentRequestLogs.slice(0, Math.max(1, Math.min(MAX_REQUEST_LOG_HISTORY, limit)));
}

function pruneAndCountAppCalls(): { minuteCalls: number; dailyCalls: number } {
  const now = Date.now();
  const cutoff = now - 60_000;
  while (appMinuteRequestTimestamps.length > 0 && appMinuteRequestTimestamps[0] < cutoff) {
    appMinuteRequestTimestamps.shift();
  }
  const todayUtc = new Date(now).toISOString().slice(0, 10);
  if (todayUtc !== appDailyUtcDate) {
    appDailyUtcDate = todayUtc;
    appDailyRequestCount = 0;
  }
  return {
    minuteCalls: appMinuteRequestTimestamps.length,
    dailyCalls: appDailyRequestCount,
  };
}

function recordAppUpstreamCall(): void {
  pruneAndCountAppCalls();
  appMinuteRequestTimestamps.push(Date.now());
  appDailyRequestCount += 1;
}

function recordCreditHeaders(res: Response): {
  apiCreditsUsed: number | null;
  apiCreditsLeft: number | null;
} {
  const rawLeft = res.headers.get('api-credits-left');
  const rawUsed = res.headers.get('api-credits-used');
  const parsedLeft = rawLeft !== null && rawLeft.trim() !== '' ? Number(rawLeft) : NaN;
  const parsedUsed = rawUsed !== null && rawUsed.trim() !== '' ? Number(rawUsed) : NaN;

  const validLeft = Number.isFinite(parsedLeft) ? parsedLeft : null;
  const validUsed = Number.isFinite(parsedUsed) ? parsedUsed : null;

  if (validLeft !== null || validUsed !== null) {
    headerCreditsLeft = validLeft;
    headerCreditsUsed = validUsed;
    headerObservedAtEpochMs = Date.now();
    headerObservedAtUtc = new Date(headerObservedAtEpochMs).toISOString();
    if (validLeft !== null && validUsed !== null) {
      const inferredLimit = Math.max(1, validLeft + validUsed);
      creditsLimitPerMinute = inferredLimit;
      if (inferredLimit <= 8) {
        detectedPlan = 'Basic (Free • 8 credits/min, 800/day)';
      } else {
        detectedPlan = `Paid (${inferredLimit} credits/min)`;
      }
    }
  }
  return { apiCreditsUsed: validUsed, apiCreditsLeft: validLeft };
}

function getEffectiveMinuteLimit(): number {
  return creditsLimitPerMinute ?? APP_BASIC_MINUTE_LIMIT;
}

function checkLocalCreditBudget(priority: 'AUTH' | 'CHART' | 'WATCHLIST'): {
  allowed: boolean;
  reason: string | null;
  retryAfterSeconds: number | null;
} {
  const { minuteCalls, dailyCalls } = pruneAndCountAppCalls();
  const minuteLimit = getEffectiveMinuteLimit();
  const dailyLimit = creditsLimitPerDay ?? APP_BASIC_DAILY_LIMIT;

  if (dailyCalls >= dailyLimit) {
    return {
      allowed: false,
      reason: `Application-local daily credit budget reached (${dailyCalls}/${dailyLimit} calls today).`,
      retryAfterSeconds: 300,
    };
  }

  // If fresh provider headers (<45s old) report 0 credits left this minute, respect immediately
  const headerIsFresh =
    headerObservedAtEpochMs !== null && Date.now() - headerObservedAtEpochMs < 45_000;
  if (headerIsFresh && headerCreditsLeft !== null) {
    if (priority === 'WATCHLIST' && headerCreditsLeft <= WATCHLIST_RESERVE_MIN_HEADROOM) {
      return {
        allowed: false,
        reason: `Deferring lazy watchlist refresh to preserve remaining per-minute credits (${headerCreditsLeft} left) for active chart requests.`,
        retryAfterSeconds: 20,
      };
    }
    if (headerCreditsLeft <= 0 && priority !== 'AUTH') {
      return {
        allowed: false,
        reason: 'Provider response headers report 0 API credits remaining in the current minute.',
        retryAfterSeconds: 45,
      };
    }
  }

  if (priority === 'WATCHLIST' && minuteCalls >= Math.max(1, minuteLimit - WATCHLIST_RESERVE_MIN_HEADROOM)) {
    const oldest = appMinuteRequestTimestamps[0] ?? Date.now();
    const waitSec = Math.max(5, Math.ceil((oldest + 60_000 - Date.now()) / 1000));
    return {
      allowed: false,
      reason: `Deferring lazy watchlist refresh (${minuteCalls}/${minuteLimit} app calls in last 60s; reserving headroom for active chart).`,
      retryAfterSeconds: waitSec,
    };
  }

  if (minuteCalls >= minuteLimit && priority !== 'AUTH') {
    const oldest = appMinuteRequestTimestamps[0] ?? Date.now();
    const waitSec = Math.max(5, Math.ceil((oldest + 60_000 - Date.now()) / 1000));
    return {
      allowed: false,
      reason: `Application-local per-minute throttle active (${minuteCalls}/${minuteLimit} calls in last 60s). Retry in ~${waitSec}s.`,
      retryAfterSeconds: waitSec,
    };
  }

  return { allowed: true, reason: null, retryAfterSeconds: null };
}

function formatUtcHms(date: Date): string {
  return date.toISOString().slice(11, 19);
}

export function resolveTwelveDataApiKey(): { apiKey: string | null; keySource: string | null } {
  const apiKey = getTwelveDataApiKey();
  return apiKey
    ? { apiKey, keySource: TWELVE_DATA_SECRET_NAME }
    : { apiKey: null, keySource: null };
}

export function sanitizeTwelveError(raw: string, apiKey?: string): string {
  return redactTwelveDataSecret(raw, apiKey);
}

/**
 * Inspects Twelve Data's actual HTTP status, JSON code, and message before classifying.
 * Never blindly labels every HTTP 403 or symbol error as a plan restriction.
 */
function isExplicitPlanRestrictionMessage(message: string): boolean {
  const lower = message.toLowerCase();
  return /available starting with|grow|pro|ultra|enterprise|plan|subscription|upgrade|not available with your|included in your/i.test(
    lower
  );
}

function classifyTwelveDataDiagnosticError(
  httpStatus: number,
  apiCode: number | null,
  message: string
): {
  errorCategory: TwelveUpstreamResult['errorCategory'];
  diagnosticErrorCategory: TwelveDataDiagnosticErrorCategory;
} {
  const lower = message.toLowerCase();
  if (
    httpStatus === 401 ||
    apiCode === 401 ||
    /apikey.*incorrect|apikey.*not specified|invalid.*api\s*key|unauthorized/i.test(lower)
  ) {
    return {
      errorCategory: 'AUTHENTICATION_FAILED',
      diagnosticErrorCategory: 'HTTP_AUTH_FAILURE',
    };
  }
  if (/run out of api credits|insufficient.*credit|daily limit|credits.*exhausted/i.test(lower)) {
    return {
      errorCategory: 'RATE_LIMIT_REACHED',
      diagnosticErrorCategory: 'INSUFFICIENT_API_CREDITS',
    };
  }
  if (
    httpStatus === 429 ||
    apiCode === 429 ||
    /rate limit|too many requests|minute limit|per minute|current minute/i.test(lower)
  ) {
    return {
      errorCategory: 'RATE_LIMIT_REACHED',
      diagnosticErrorCategory: 'RATE_LIMIT_EXCEEDED',
    };
  }
  if (isExplicitPlanRestrictionMessage(message)) {
    return {
      errorCategory: 'LIMITED_ACCESS',
      diagnosticErrorCategory: 'SUBSCRIPTION_RESTRICTION',
    };
  }
  if (/invalid.*interval|unsupported.*interval|interval.*not supported|invalid.*timeframe/i.test(lower)) {
    return {
      errorCategory: 'DATA_UNAVAILABLE',
      diagnosticErrorCategory: 'INVALID_TIMEFRAME',
    };
  }
  if (
    httpStatus === 404 ||
    apiCode === 404 ||
    /symbol.*not found|symbol.*missing|invalid.*symbol|parameter.*symbol|figi/i.test(lower)
  ) {
    return {
      errorCategory: 'DATA_UNAVAILABLE',
      diagnosticErrorCategory: 'UNSUPPORTED_SYMBOL',
    };
  }
  if (httpStatus === 403 || apiCode === 403) {
    return {
      errorCategory: 'DATA_UNAVAILABLE',
      diagnosticErrorCategory: 'SUBSCRIPTION_RESTRICTION',
    };
  }
  if (httpStatus === 400 || apiCode === 400) {
    return {
      errorCategory: 'DATA_UNAVAILABLE',
      diagnosticErrorCategory: 'UNSUPPORTED_SYMBOL',
    };
  }
  return {
    errorCategory: 'DISCONNECTED',
    diagnosticErrorCategory: 'NETWORK_FAILURE',
  };
}

function parseRetryAfterSeconds(res: Response, message: string): number {
  const headerVal = res.headers.get('retry-after');
  if (headerVal) {
    const parsed = Number(headerVal);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(300, Math.ceil(parsed));
    }
  }
  if (/next minute|per minute|current minute/i.test(message)) {
    return 62;
  }
  return 60;
}

export function isTwelveDataRestAuthenticated(): boolean {
  return restAuthenticated === true;
}

export function getTwelveDataUsageMetrics(): TwelveDataUsageMetrics {
  let totalCandles = 0;
  for (const s of seriesCache.values()) {
    totalCandles += s.candles.length;
  }
  const { minuteCalls, dailyCalls } = pruneAndCountAppCalls();
  const minuteLimit = getEffectiveMinuteLimit();
  const dailyLimit = creditsLimitPerDay ?? APP_BASIC_DAILY_LIMIT;
  const quotaExhausted =
    dailyCalls >= dailyLimit || Date.now() < rateLimitedUntilEpochMs;
  const warningActive =
    quotaExhausted ||
    dailyCalls >= Math.ceil(dailyLimit * 0.75) ||
    minuteCalls >= Math.max(1, minuteLimit - 1);

  return {
    provider: 'Twelve Data',
    plan: detectedPlan,
    totalUpstreamCalls: usageStats.totalUpstreamCalls,
    cacheHits: usageStats.cacheHits,
    dedupedCalls: usageStats.dedupedCalls,
    rateLimitHits: usageStats.rateLimitHits,
    cachedSeriesCount: seriesCache.size,
    cachedCandlesTotal: totalCandles,
    creditsUsedToday: creditsUsedToday ?? dailyCalls,
    creditsLimitPerMinute,
    creditsLimitPerDay,
    headerCreditsUsed,
    headerCreditsLeft,
    headerObservedAtUtc,
    appCallsLastMinute: minuteCalls,
    appMinuteLimit: minuteLimit,
    appCallsToday: dailyCalls,
    appDailyLimit: dailyLimit,
    quotaExhausted,
    warningActive,
    zeroCostMode: true,
    externalUsageCaveat: EXTERNAL_USAGE_CAVEAT,
    lastCallUtc: usageStats.lastCallUtc,
  };
}

export function getTwelveDataProviderSnapshot(): TwelveDataProviderSnapshot {
  const { apiKey } = resolveTwelveDataApiKey();
  const now = Date.now();
  const { dailyCalls } = pruneAndCountAppCalls();
  const dailyLimit = creditsLimitPerDay ?? APP_BASIC_DAILY_LIMIT;
  let status: ProviderHealthStatus = lastStatus;
  if (!apiKey) {
    status = 'AUTHENTICATION_FAILED';
  } else if (now < rateLimitedUntilEpochMs || dailyCalls >= dailyLimit) {
    status = 'RATE_LIMIT_REACHED';
  } else if (lastSuccessfulUpdateEpochMs !== null && status === 'DISCONNECTED') {
    status = 'CONNECTED';
  }

  const restrictionsObj: Record<string, string> = {};
  for (const [k, v] of restrictedTimeframes.entries()) {
    restrictionsObj[k] = v;
  }

  return {
    provider: 'Twelve Data',
    status,
    keyConfigured: Boolean(apiKey),
    availableTimeframes: Array.from(verifiedTimeframes),
    restrictedTimeframes: restrictionsObj,
    lastSuccessfulUpdateUtc,
    lastSuccessfulUpdateEpochMs,
    dataFreshnessSeconds:
      lastSuccessfulUpdateEpochMs !== null
        ? Math.max(0, Math.floor((now - lastSuccessfulUpdateEpochMs) / 1000))
        : null,
    delaySeconds: null,
    subscriptionRestrictions: subscriptionRestrictionNote,
    errorMessage: !apiKey ? TWELVE_DATA_MISSING_KEY_MESSAGE : lastErrorMessage,
    websocketSuspended: TWELVE_DATA_WEBSOCKET_SUSPENDED,
    apiUsage: getTwelveDataUsageMetrics(),
  };
}

async function callTwelveDataEndpoint(
  endpointPath: string,
  queryParams: Record<string, string>,
  apiKey: string,
  priority: 'AUTH' | 'CHART' | 'WATCHLIST' = 'CHART'
): Promise<TwelveUpstreamResult> {
  const requestId = createTwelveRequestId();
  const url = new URL(`${TWELVE_DATA_BASE_URL}${endpointPath}`);
  for (const [k, v] of Object.entries(queryParams)) {
    url.searchParams.set(k, v);
  }
  const dedupKey = url.toString();

  const existingFlight = inFlightEndpointRequests.get(dedupKey);
  if (existingFlight) {
    usageStats.dedupedCalls += 1;
    return existingFlight;
  }

  const now = Date.now();
  if (now < rateLimitedUntilEpochMs && priority !== 'AUTH') {
    const remainingSec = Math.max(1, Math.ceil((rateLimitedUntilEpochMs - now) / 1000));
    return {
      ok: false,
      requestId,
      httpStatus: 429,
      apiCode: 429,
      providerResponseStatus: 'rate_limit_cooldown',
      latencyMs: 0,
      data: {},
      errorCategory: 'RATE_LIMIT_REACHED',
      diagnosticErrorCategory: 'RATE_LIMIT_EXCEEDED',
      errorMessage: `Twelve Data rate-limit cooldown active (${remainingSec}s remaining). Preserving cached data.`,
      retryAfterSeconds: remainingSec,
    };
  }

  const budgetCheck = checkLocalCreditBudget(priority);
  if (!budgetCheck.allowed) {
    const isDailyOrCreditZero = Boolean(
      budgetCheck.reason && /daily credit budget|0 api credits/i.test(budgetCheck.reason)
    );
    return {
      ok: false,
      requestId,
      httpStatus: 429,
      apiCode: 429,
      providerResponseStatus: 'local_budget_deferred',
      latencyMs: 0,
      data: {},
      errorCategory: 'RATE_LIMIT_REACHED',
      diagnosticErrorCategory: isDailyOrCreditZero
        ? 'INSUFFICIENT_API_CREDITS'
        : 'RATE_LIMIT_EXCEEDED',
      errorMessage: budgetCheck.reason ?? 'Twelve Data local credit governor deferred request.',
      retryAfterSeconds: budgetCheck.retryAfterSeconds ?? 30,
    };
  }

  const flight = (async (): Promise<TwelveUpstreamResult> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const reqStartMs = Date.now();

    try {
      usageStats.totalUpstreamCalls += 1;
      usageStats.lastCallUtc = formatUtcHms(new Date());
      recordAppUpstreamCall();

      // Official Twelve Data Authorization header from central config (keeps API key out of URLs/logs)
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: getTwelveDataRestHeaders(apiKey),
        signal: controller.signal,
      });

      // Prefer response headers (`api-credits-used`, `api-credits-left`) over extra `/api_usage` calls
      recordCreditHeaders(res);

      let payload: Record<string, unknown> = {};
      let jsonParseFailed = false;
      try {
        const parsedJson: unknown = await res.json();
        if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
          payload = parsedJson as Record<string, unknown>;
        } else {
          jsonParseFailed = true;
        }
      } catch {
        jsonParseFailed = true;
        payload = {};
      }

      const latencyMs = Date.now() - reqStartMs;

      if (jsonParseFailed && res.ok) {
        const parseErrMsg = `Twelve Data returned HTTP ${res.status} with non-JSON or malformed response body.`;
        lastErrorMessage = parseErrMsg;
        lastErrorRecord = {
          category: 'BACKEND_PARSING_ERROR',
          httpStatus: res.status,
          message: parseErrMsg,
          endpoint: endpointPath,
          symbol: queryParams.symbol ?? null,
          atUtc: new Date().toISOString(),
        };
        return {
          ok: false,
          requestId,
          httpStatus: res.status,
          apiCode: null,
          providerResponseStatus: 'malformed_json',
          latencyMs,
          data: {},
          errorCategory: 'DATA_UNAVAILABLE',
          diagnosticErrorCategory: 'BACKEND_PARSING_ERROR',
          errorMessage: parseErrMsg,
          retryAfterSeconds: null,
        };
      }

      const apiStatus = typeof payload.status === 'string' ? payload.status.toLowerCase() : null;
      const apiCode = typeof payload.code === 'number' ? payload.code : null;
      const rawMessage =
        typeof payload.message === 'string'
          ? payload.message
          : !res.ok
            ? `Twelve Data returned HTTP ${res.status}.`
            : '';

      if (!res.ok || apiStatus === 'error' || (apiCode !== null && apiCode >= 400)) {
        const cleanMsg = sanitizeTwelveError(
          rawMessage || `Twelve Data error (${apiCode ?? res.status})`,
          apiKey
        );
        const { errorCategory: category, diagnosticErrorCategory } =
          classifyTwelveDataDiagnosticError(res.status, apiCode, cleanMsg);
        let retryAfterSeconds: number | null = null;

        if (category === 'RATE_LIMIT_REACHED') {
          usageStats.rateLimitHits += 1;
          retryAfterSeconds = parseRetryAfterSeconds(res, cleanMsg);
          rateLimitedUntilEpochMs = Date.now() + retryAfterSeconds * 1000;
          lastStatus = 'RATE_LIMIT_REACHED';
          lastErrorMessage = cleanMsg;
        } else if (category === 'AUTHENTICATION_FAILED') {
          restAuthenticated = false;
          lastStatus = 'AUTHENTICATION_FAILED';
          lastErrorMessage = cleanMsg;
        } else if (category === 'LIMITED_ACCESS') {
          subscriptionRestrictionNote = cleanMsg;
          lastErrorMessage = cleanMsg;
          if (verifiedTimeframes.size === 0) {
            lastStatus = 'LIMITED_ACCESS';
          }
        } else {
          lastErrorMessage = cleanMsg;
        }

        lastErrorRecord = {
          category: diagnosticErrorCategory,
          httpStatus: res.status,
          message: cleanMsg,
          endpoint: endpointPath,
          symbol: queryParams.symbol ?? null,
          atUtc: new Date().toISOString(),
        };

        return {
          ok: false,
          requestId,
          httpStatus: res.status,
          apiCode,
          providerResponseStatus: apiStatus ?? `http_${res.status}`,
          latencyMs,
          data: payload,
          errorCategory: category,
          diagnosticErrorCategory,
          errorMessage: cleanMsg,
          retryAfterSeconds,
        };
      }

      const okNow = Date.now();
      restAuthenticated = true;
      lastSuccessfulUpdateEpochMs = okNow;
      lastSuccessfulUpdateUtc = formatUtcHms(new Date(okNow));
      lastStatus = 'CONNECTED';
      lastErrorMessage = null;
      lastSuccessfulRequestRecord = {
        endpoint: endpointPath,
        symbol: queryParams.symbol ?? null,
        httpStatus: res.status,
        latencyMs,
        atUtc: new Date(okNow).toISOString(),
      };

      return {
        ok: true,
        requestId,
        httpStatus: res.status,
        apiCode: 200,
        providerResponseStatus: apiStatus ?? 'ok',
        latencyMs,
        data: payload,
        errorCategory: null,
        diagnosticErrorCategory: null,
        errorMessage: null,
        retryAfterSeconds: null,
      };
    } catch (err) {
      const latencyMs = Date.now() - reqStartMs;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      const msg = isAbort
        ? 'Twelve Data request timed out after 15 seconds.'
        : sanitizeTwelveError(err instanceof Error ? err.message : 'Network error reaching Twelve Data.', apiKey);
      lastErrorMessage = msg;
      lastErrorRecord = {
        category: 'NETWORK_FAILURE',
        httpStatus: isAbort ? 504 : 502,
        message: msg,
        endpoint: endpointPath,
        symbol: queryParams.symbol ?? null,
        atUtc: new Date().toISOString(),
      };
      if (lastSuccessfulUpdateEpochMs === null) {
        lastStatus = 'DISCONNECTED';
      }
      return {
        ok: false,
        requestId,
        httpStatus: isAbort ? 504 : 502,
        apiCode: null,
        providerResponseStatus: isAbort ? 'timeout' : 'network_error',
        latencyMs,
        data: {},
        errorCategory: 'DISCONNECTED',
        diagnosticErrorCategory: 'NETWORK_FAILURE',
        errorMessage: msg,
        retryAfterSeconds: null,
      };
    } finally {
      clearTimeout(timeout);
      inFlightEndpointRequests.delete(dedupKey);
    }
  })();

  inFlightEndpointRequests.set(dedupKey, flight);
  return flight;
}

function parseTwelveDatetimeToUtcMs(rawDatetime: string): { ms: number; utcStr: string } | null {
  const trimmed = rawDatetime.trim();
  if (!trimmed) return null;
  let iso: string;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    iso = `${trimmed}T00:00:00Z`;
  } else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    iso = trimmed.replace(' ', 'T') + 'Z';
  } else if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    iso = trimmed.endsWith('Z') ? trimmed : `${trimmed}Z`;
  } else {
    iso = trimmed;
  }
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const utcStr = new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
  return { ms, utcStr };
}

function parseTwelveValuesToCandles(
  values: unknown[],
  interval: string,
  precision: number
): { candles: TwelveDataCandle[]; hasReliableVolume: boolean } {
  const intervalMs = (TWELVE_DATA_INTERVAL_MINUTES[interval] ?? 60) * 60_000;
  const nowMs = Date.now();
  const dedupMap = new Map<number, TwelveDataCandle>();
  let positiveVolCount = 0;

  const roundP = (n: number) => Number(n.toFixed(precision));

  for (const item of values) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const dtRaw = typeof row.datetime === 'string' ? row.datetime : '';
    const parsedDt = parseTwelveDatetimeToUtcMs(dtRaw);
    if (!parsedDt) continue;

    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0 ||
      high < low
    ) {
      continue;
    }

    const volRaw = row.volume !== undefined && row.volume !== null ? Number(row.volume) : 0;
    const volume = Number.isFinite(volRaw) && volRaw > 0 ? volRaw : 0;
    if (volume > 0) positiveVolCount += 1;

    const safeOpen = roundP(open);
    const safeClose = roundP(close);
    const safeHigh = roundP(Math.max(high, open, close));
    const safeLow = roundP(Math.min(low, open, close));
    const isComplete = parsedDt.ms + intervalMs <= nowMs;

    dedupMap.set(parsedDt.ms, {
      timestamp: parsedDt.ms,
      open: safeOpen,
      high: safeHigh,
      low: safeLow,
      close: safeClose,
      volume,
      previousClose: null,
      datetimeUtc: parsedDt.utcStr,
      isComplete,
      isOhlcTrue: true,
      provider: 'Twelve Data',
    });
  }

  const sorted = Array.from(dedupMap.values()).sort((a, b) => a.timestamp - b.timestamp);
  for (let i = 0; i < sorted.length; i++) {
    sorted[i].previousClose = i > 0 ? sorted[i - 1].close : null;
    // Any bar superseded by a later chronological bar is definitively closed;
    // only the final bar in the series can remain open/incomplete (e.g., FX/Gold daily rollover).
    if (i < sorted.length - 1) {
      sorted[i].isComplete = true;
    } else {
      sorted[i].isComplete = sorted[i].timestamp + intervalMs <= nowMs;
    }
  }

  return {
    candles: sorted,
    hasReliableVolume: positiveVolCount >= Math.max(3, Math.floor(sorted.length * 0.2)),
  };
}

function mergeIncrementalCandles(
  existing: TwelveDataCandle[],
  incoming: TwelveDataCandle[],
  interval: string
): TwelveDataCandle[] {
  const intervalMs = (TWELVE_DATA_INTERVAL_MINUTES[interval] ?? 60) * 60_000;
  const nowMs = Date.now();
  const byTs = new Map<number, TwelveDataCandle>();
  for (const c of existing) {
    byTs.set(c.timestamp, c);
  }
  for (const c of incoming) {
    byTs.set(c.timestamp, c);
  }
  const merged = Array.from(byTs.values())
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-MAX_CACHED_BARS_PER_SERIES);

  for (let i = 0; i < merged.length; i++) {
    merged[i].previousClose = i > 0 ? merged[i - 1].close : null;
    merged[i].isComplete =
      i < merged.length - 1 ? true : merged[i].timestamp + intervalMs <= nowMs;
  }
  return merged;
}

export interface TwelveSeriesFetchOutcome {
  ok: boolean;
  fromCache: boolean;
  symbol: string;
  interval: string;
  candles: TwelveDataCandle[];
  currencyBase: string;
  currencyQuote: string;
  instrumentType: string;
  exchange: string | null;
  exchangeTimezone: string | null;
  rawLatestDatetime: string | null;
  hasReliableVolume: boolean;
  fetchedAtUtc: string;
  fetchedAtEpochMs: number;
  errorCategory: TwelveUpstreamResult['errorCategory'];
  diagnosticErrorCategory: TwelveDataDiagnosticErrorCategory | null;
  errorMessage: string | null;
  retryAfterSeconds: number | null;
  requestLog: TwelveDataRequestLogEntry | null;
}

function inferPrecision(symbol: string): number {
  const upper = symbol.toUpperCase();
  if (/JPY/i.test(upper)) return 3;
  if (/^(XAU|XAG|XPT|XPD|BTC|ETH|SOL|BNB)/i.test(upper)) return 2;
  if (/^US(10|02|30)Y|DE10Y|UK10Y/i.test(upper)) return 3;
  // Equities & ETFs (no slash)
  if (!upper.includes('/')) return 2;
  return 5;
}

export async function fetchTwelveDataSeries(
  rawSymbol: string,
  rawInterval: string,
  forceRefresh: boolean,
  requestedOutputSize?: number
): Promise<TwelveSeriesFetchOutcome> {
  const symbol = rawSymbol.trim().toUpperCase();
  const interval = rawInterval.trim();
  const tfCode = INTERVAL_TO_CODE[interval] ?? interval;
  const cacheKey = `${symbol}_${interval}`;
  const now = Date.now();
  const clampedRequestedSize =
    typeof requestedOutputSize === 'number' && Number.isFinite(requestedOutputSize) && requestedOutputSize > 0
      ? Math.max(1, Math.min(MAX_DEEP_FETCH_OUTPUTSIZE, Math.floor(requestedOutputSize)))
      : null;

  if (!TWELVE_DATA_INTERVAL_MINUTES[interval]) {
    const errMsg = `Unsupported Twelve Data interval: ${interval}.`;
    const logEntry = recordStructuredRequestLog({
      symbol,
      timeframe: tfCode,
      endpointCategory: 'TIME_SERIES',
      httpStatus: 400,
      providerResponseStatus: 'invalid_timeframe',
      returnedCandleCount: 0,
      dataTimestamp: null,
      cacheStatus: 'MISS',
      diagnosticErrorCategory: 'INVALID_TIMEFRAME',
      errorMessage: errMsg,
      latencyMs: 0,
    });
    return {
      ok: false,
      fromCache: false,
      symbol,
      interval,
      candles: [],
      currencyBase: symbol.split('/')[0] ?? symbol,
      currencyQuote: symbol.split('/')[1] ?? 'USD',
      instrumentType: 'Spot',
      exchange: null,
      exchangeTimezone: null,
      rawLatestDatetime: null,
      hasReliableVolume: false,
      fetchedAtUtc: formatUtcHms(new Date(now)),
      fetchedAtEpochMs: now,
      errorCategory: 'DATA_UNAVAILABLE',
      diagnosticErrorCategory: 'INVALID_TIMEFRAME',
      errorMessage: errMsg,
      retryAfterSeconds: null,
      requestLog: logEntry,
    };
  }

  const { apiKey } = resolveTwelveDataApiKey();
  if (!apiKey) {
    lastStatus = 'AUTHENTICATION_FAILED';
    const logEntry = recordStructuredRequestLog({
      symbol,
      timeframe: tfCode,
      endpointCategory: 'TIME_SERIES',
      httpStatus: 401,
      providerResponseStatus: 'missing_api_key',
      returnedCandleCount: 0,
      dataTimestamp: null,
      cacheStatus: 'MISS',
      diagnosticErrorCategory: 'HTTP_AUTH_FAILURE',
      errorMessage: TWELVE_DATA_MISSING_KEY_MESSAGE,
      latencyMs: 0,
    });
    return {
      ok: false,
      fromCache: false,
      symbol,
      interval,
      candles: [],
      currencyBase: symbol.split('/')[0] ?? symbol,
      currencyQuote: symbol.split('/')[1] ?? 'USD',
      instrumentType: 'Spot',
      exchange: null,
      exchangeTimezone: null,
      rawLatestDatetime: null,
      hasReliableVolume: false,
      fetchedAtUtc: formatUtcHms(new Date(now)),
      fetchedAtEpochMs: now,
      errorCategory: 'AUTHENTICATION_FAILED',
      diagnosticErrorCategory: 'HTTP_AUTH_FAILURE',
      errorMessage: TWELVE_DATA_MISSING_KEY_MESSAGE,
      retryAfterSeconds: null,
      requestLog: logEntry,
    };
  }

  // Strict Auth Gate: Do NOT fire historical /time_series calls while REST auth is failing (HTTP 401)
  if (restAuthenticated === false && !forceRefresh) {
    const authErrMsg =
      lastErrorMessage ??
      'Twelve Data REST authentication failed (HTTP 401). Historical candle requests are paused until REST authentication succeeds.';
    const logEntry = recordStructuredRequestLog({
      symbol,
      timeframe: tfCode,
      endpointCategory: 'TIME_SERIES',
      httpStatus: 401,
      providerResponseStatus: 'auth_gate_paused',
      returnedCandleCount: 0,
      dataTimestamp: null,
      cacheStatus: 'MISS',
      diagnosticErrorCategory: 'HTTP_AUTH_FAILURE',
      errorMessage: authErrMsg,
      latencyMs: 0,
    });
    return {
      ok: false,
      fromCache: false,
      symbol,
      interval,
      candles: [],
      currencyBase: symbol.split('/')[0] ?? symbol,
      currencyQuote: symbol.split('/')[1] ?? 'USD',
      instrumentType: 'Spot',
      exchange: null,
      exchangeTimezone: null,
      rawLatestDatetime: null,
      hasReliableVolume: false,
      fetchedAtUtc: formatUtcHms(new Date(now)),
      fetchedAtEpochMs: now,
      errorCategory: 'AUTHENTICATION_FAILED',
      diagnosticErrorCategory: 'HTTP_AUTH_FAILURE',
      errorMessage: authErrMsg,
      retryAfterSeconds: null,
      requestLog: logEntry,
    };
  }

  const cached = seriesCache.get(cacheKey);
  const ttl = forceRefresh
    ? MIN_FORCE_REFRESH_COOLDOWN_MS
    : TWELVE_DATA_INTERVAL_TTL_MS[interval] ?? 180_000;
  const cacheSatisfiesRequestedDepth =
    clampedRequestedSize === null || (cached ? cached.candles.length >= Math.min(clampedRequestedSize, Math.floor(clampedRequestedSize * 0.9)) : false);

  if (
    cached &&
    cached.candles.length > 0 &&
    cacheSatisfiesRequestedDepth &&
    now - cached.fetchedAtEpochMs < ttl
  ) {
    usageStats.cacheHits += 1;
    const latestCachedTs = cached.candles[cached.candles.length - 1]?.datetimeUtc ?? null;
    const logEntry = recordStructuredRequestLog({
      symbol,
      timeframe: tfCode,
      endpointCategory: 'TIME_SERIES',
      httpStatus: 200,
      providerResponseStatus: 'cache_hit',
      returnedCandleCount: cached.candles.length,
      dataTimestamp: latestCachedTs,
      cacheStatus: 'HIT',
      diagnosticErrorCategory: null,
      errorMessage: null,
      latencyMs: 0,
    });
    return {
      ok: true,
      fromCache: true,
      symbol,
      interval,
      candles: cached.candles,
      currencyBase: cached.currencyBase,
      currencyQuote: cached.currencyQuote,
      instrumentType: cached.instrumentType,
      exchange: cached.exchange,
      exchangeTimezone: cached.exchangeTimezone,
      rawLatestDatetime: cached.rawLatestDatetime,
      hasReliableVolume: cached.hasReliableVolume,
      fetchedAtUtc: cached.fetchedAtUtc,
      fetchedAtEpochMs: cached.fetchedAtEpochMs,
      errorCategory: null,
      diagnosticErrorCategory: null,
      errorMessage: null,
      retryAfterSeconds: null,
      requestLog: logEntry,
    };
  }

  const flightKey = clampedRequestedSize ? `${cacheKey}_${clampedRequestedSize}` : cacheKey;
  const existingFlight = inFlightSeriesRequests.get(flightKey);
  if (existingFlight) {
    usageStats.dedupedCalls += 1;
    return existingFlight;
  }

  const work = (async (): Promise<TwelveSeriesFetchOutcome> => {
    // Incremental update optimization unless explicit deep-fetch depth was requested beyond current cache
    const needsDeepFetch =
      clampedRequestedSize !== null && (!cached || cached.candles.length < clampedRequestedSize);
    const outputsize = needsDeepFetch
      ? clampedRequestedSize
      : cached && cached.candles.length >= 40
        ? INCREMENTAL_OUTPUTSIZE
        : DEFAULT_INITIAL_OUTPUTSIZE;

    const queryParams = {
      symbol,
      interval,
      outputsize: String(outputsize),
      timezone: 'UTC',
      order: 'ASC',
    };

    const res = await callTwelveDataEndpoint('/time_series', queryParams, apiKey);

    if (!res.ok) {
      if (res.errorCategory === 'LIMITED_ACCESS') {
        if (symbol === 'XAU/USD') {
          restrictedTimeframes.set(tfCode, res.errorMessage ?? 'Restricted on current Twelve Data subscription.');
        }
        recordVerifiedInstrumentResult(symbol, {
          status:
            res.errorMessage && isExplicitPlanRestrictionMessage(res.errorMessage)
              ? 'FORBIDDEN_PLAN_RESTRICTION'
              : 'FORBIDDEN_OTHER',
          httpStatus: res.httpStatus,
          price: null,
          providerMessage: res.errorMessage,
          checkedAtUtc: new Date().toISOString(),
        });
      }
      // Return cached data if rate-limited or transient network failure so dashboard remains usable
      if (cached && cached.candles.length > 0 && res.errorCategory !== 'AUTHENTICATION_FAILED') {
        const latestCachedTs = cached.candles[cached.candles.length - 1]?.datetimeUtc ?? null;
        const logEntry = recordStructuredRequestLog({
          requestId: res.requestId,
          symbol,
          timeframe: tfCode,
          endpointCategory: 'TIME_SERIES',
          httpStatus: res.httpStatus,
          providerResponseStatus: res.providerResponseStatus,
          returnedCandleCount: cached.candles.length,
          dataTimestamp: latestCachedTs,
          cacheStatus: 'STALE_FALLBACK',
          diagnosticErrorCategory: res.diagnosticErrorCategory,
          errorMessage: res.errorMessage,
          latencyMs: res.latencyMs,
        });
        return {
          ok: true,
          fromCache: true,
          symbol,
          interval,
          candles: cached.candles,
          currencyBase: cached.currencyBase,
          currencyQuote: cached.currencyQuote,
          instrumentType: cached.instrumentType,
          exchange: cached.exchange,
          exchangeTimezone: cached.exchangeTimezone,
          rawLatestDatetime: cached.rawLatestDatetime,
          hasReliableVolume: cached.hasReliableVolume,
          fetchedAtUtc: cached.fetchedAtUtc,
          fetchedAtEpochMs: cached.fetchedAtEpochMs,
          errorCategory: res.errorCategory,
          diagnosticErrorCategory: res.diagnosticErrorCategory,
          errorMessage: res.errorMessage,
          retryAfterSeconds: res.retryAfterSeconds,
          requestLog: logEntry,
        };
      }

      const errMsg = res.errorMessage ?? `Twelve Data failed to return ${symbol} ${interval} candles.`;
      const logEntry = recordStructuredRequestLog({
        requestId: res.requestId,
        symbol,
        timeframe: tfCode,
        endpointCategory: 'TIME_SERIES',
        httpStatus: res.httpStatus,
        providerResponseStatus: res.providerResponseStatus,
        returnedCandleCount: 0,
        dataTimestamp: null,
        cacheStatus: 'MISS',
        diagnosticErrorCategory: res.diagnosticErrorCategory ?? 'NETWORK_FAILURE',
        errorMessage: errMsg,
        latencyMs: res.latencyMs,
      });

      return {
        ok: false,
        fromCache: false,
        symbol,
        interval,
        candles: [],
        currencyBase: symbol.split('/')[0] ?? symbol,
        currencyQuote: symbol.split('/')[1] ?? 'USD',
        instrumentType: 'Spot',
        exchange: null,
        exchangeTimezone: null,
        rawLatestDatetime: null,
        hasReliableVolume: false,
        fetchedAtUtc: formatUtcHms(new Date()),
        fetchedAtEpochMs: Date.now(),
        errorCategory: res.errorCategory,
        diagnosticErrorCategory: res.diagnosticErrorCategory ?? 'NETWORK_FAILURE',
        errorMessage: errMsg,
        retryAfterSeconds: res.retryAfterSeconds,
        requestLog: logEntry,
      };
    }

    const rawValues = Array.isArray(res.data.values) ? res.data.values : [];
    const lastRawRow =
      rawValues.length > 0 && typeof rawValues[rawValues.length - 1] === 'object' && rawValues[rawValues.length - 1] !== null
        ? (rawValues[rawValues.length - 1] as Record<string, unknown>)
        : null;
    const rawLatestDatetime =
      lastRawRow && typeof lastRawRow.datetime === 'string' ? lastRawRow.datetime : null;

    const precision = inferPrecision(symbol);
    const { candles: parsed, hasReliableVolume } = parseTwelveValuesToCandles(
      rawValues,
      interval,
      precision
    );

    if (parsed.length === 0) {
      const diagCat: TwelveDataDiagnosticErrorCategory =
        rawValues.length === 0 ? 'EMPTY_RESPONSE' : 'BACKEND_PARSING_ERROR';
      const msg =
        rawValues.length === 0
          ? `Twelve Data returned an empty values array for ${symbol} (${interval}).`
          : `Twelve Data returned ${rawValues.length} raw rows for ${symbol} (${interval}), but 0 passed OHLC/timestamp validation.`;
      if (symbol === 'XAU/USD') {
        restrictedTimeframes.set(tfCode, msg);
      }
      const logEntry = recordStructuredRequestLog({
        requestId: res.requestId,
        symbol,
        timeframe: tfCode,
        endpointCategory: 'TIME_SERIES',
        httpStatus: res.httpStatus,
        providerResponseStatus: res.providerResponseStatus,
        returnedCandleCount: 0,
        dataTimestamp: rawLatestDatetime,
        cacheStatus: 'MISS',
        diagnosticErrorCategory: diagCat,
        errorMessage: msg,
        latencyMs: res.latencyMs,
      });
      return {
        ok: false,
        fromCache: false,
        symbol,
        interval,
        candles: cached?.candles ?? [],
        currencyBase: symbol.split('/')[0] ?? symbol,
        currencyQuote: symbol.split('/')[1] ?? 'USD',
        instrumentType: 'Spot',
        exchange: null,
        exchangeTimezone: null,
        rawLatestDatetime: null,
        hasReliableVolume: false,
        fetchedAtUtc: formatUtcHms(new Date()),
        fetchedAtEpochMs: Date.now(),
        errorCategory: 'DATA_UNAVAILABLE',
        diagnosticErrorCategory: diagCat,
        errorMessage: msg,
        retryAfterSeconds: null,
        requestLog: logEntry,
      };
    }

    const finalCandles =
      cached && cached.candles.length > 0
        ? mergeIncrementalCandles(cached.candles, parsed, interval)
        : parsed;

    const meta =
      res.data.meta && typeof res.data.meta === 'object'
        ? (res.data.meta as Record<string, unknown>)
        : {};
    const fetchedAtEpochMs = Date.now();
    const fetchedAtUtc = formatUtcHms(new Date(fetchedAtEpochMs));

    const entry: CachedTwelveSeries = {
      symbol,
      interval,
      candles: finalCandles,
      fetchedAtEpochMs,
      fetchedAtUtc,
      currencyBase:
        typeof meta.currency_base === 'string' && meta.currency_base
          ? meta.currency_base
          : symbol.split('/')[0] ?? symbol,
      currencyQuote:
        typeof meta.currency_quote === 'string' && meta.currency_quote
          ? meta.currency_quote
          : symbol.split('/')[1] ?? 'US Dollar',
      instrumentType:
        typeof meta.type === 'string' && meta.type ? meta.type : 'Physical Currency / Spot',
      exchange: typeof meta.exchange === 'string' ? meta.exchange : null,
      exchangeTimezone:
        typeof meta.exchange_timezone === 'string' && meta.exchange_timezone
          ? meta.exchange_timezone
          : 'UTC',
      rawLatestDatetime,
      hasReliableVolume,
    };

    seriesCache.set(cacheKey, entry);
    if (symbol === 'XAU/USD') {
      verifiedTimeframes.add(tfCode);
      restrictedTimeframes.delete(tfCode);
    }

    // Keep instrument availability registry synced on successful series load (0 extra credits)
    const latestBar = finalCandles[finalCandles.length - 1];
    if (latestBar) {
      recordVerifiedInstrumentResult(symbol, {
        status: 'AVAILABLE',
        httpStatus: 200,
        price: latestBar.close,
        providerMessage: null,
        checkedAtUtc: new Date(fetchedAtEpochMs).toISOString(),
      });
    }

    const logEntry = recordStructuredRequestLog({
      requestId: res.requestId,
      symbol,
      timeframe: tfCode,
      endpointCategory: 'TIME_SERIES',
      httpStatus: res.httpStatus,
      providerResponseStatus: res.providerResponseStatus,
      returnedCandleCount: finalCandles.length,
      dataTimestamp: latestBar?.datetimeUtc ?? rawLatestDatetime,
      cacheStatus: 'MISS',
      diagnosticErrorCategory: null,
      errorMessage: null,
      latencyMs: res.latencyMs,
    });

    return {
      ok: true,
      fromCache: false,
      symbol,
      interval,
      candles: finalCandles,
      currencyBase: entry.currencyBase,
      currencyQuote: entry.currencyQuote,
      instrumentType: entry.instrumentType,
      exchange: entry.exchange,
      exchangeTimezone: entry.exchangeTimezone,
      rawLatestDatetime: entry.rawLatestDatetime,
      hasReliableVolume,
      fetchedAtUtc,
      fetchedAtEpochMs,
      errorCategory: null,
      diagnosticErrorCategory: null,
      errorMessage: null,
      retryAfterSeconds: null,
      requestLog: logEntry,
    };
  })();

  inFlightSeriesRequests.set(flightKey, work);
  try {
    return await work;
  } finally {
    inFlightSeriesRequests.delete(flightKey);
  }
}

export type TwelvePaginationStatus =
  | 'COMPLETE'
  | 'CACHED'
  | 'PARTIAL_QUOTA'
  | 'PROVIDER_EARLIEST_REACHED'
  | 'PARTIAL_ERROR'
  | 'ERROR';

export interface TwelvePaginatedHistoryOutcome extends TwelveSeriesFetchOutcome {
  pagesFetched: number;
  providerMaxPerRequest: number;
  maxSupportedPages: number;
  requestedTargetBars: number;
  requestedStartDateUtc: string | null;
  paginationStatus: TwelvePaginationStatus;
  paginationNote: string;
}

/**
 * Retrieves deep verified historical OHLC series from Twelve Data using backward `end_date`
 * pagination (up to 5,000 bars per API credit, max 3 pages = 15,000 bars) while honoring
 * rate limits, daily credit caps, and warm cache reuse.
 */
export async function fetchTwelveDataHistoricalPaginated(
  rawSymbol: string,
  rawInterval: string,
  options: {
    targetBars?: number;
    maxPages?: number;
    requestedStartDateUtc?: string | null;
    forceRefresh?: boolean;
  } = {}
): Promise<TwelvePaginatedHistoryOutcome> {
  const symbol = rawSymbol.trim().toUpperCase();
  const interval = rawInterval.trim();
  const tfCode = INTERVAL_TO_CODE[interval] ?? interval;
  const cacheKey = `${symbol}_${interval}`;
  const requestedTargetBars =
    typeof options.targetBars === 'number' && Number.isFinite(options.targetBars) && options.targetBars > 0
      ? Math.max(100, Math.min(MAX_PAGINATED_HISTORY_BARS, Math.floor(options.targetBars)))
      : MAX_DEEP_FETCH_OUTPUTSIZE;
  const requestedPages =
    typeof options.maxPages === 'number' && Number.isFinite(options.maxPages) && options.maxPages > 0
      ? Math.max(1, Math.min(MAX_PAGINATED_HISTORY_PAGES, Math.floor(options.maxPages)))
      : Math.max(1, Math.min(MAX_PAGINATED_HISTORY_PAGES, Math.ceil(requestedTargetBars / MAX_DEEP_FETCH_OUTPUTSIZE)));

  const requestedStartDateUtc =
    typeof options.requestedStartDateUtc === 'string' && options.requestedStartDateUtc.trim()
      ? options.requestedStartDateUtc.trim()
      : null;
  const parsedReqStartMs = requestedStartDateUtc
    ? Date.parse(
        /^\d{4}-\d{2}-\d{2}$/.test(requestedStartDateUtc)
          ? `${requestedStartDateUtc}T00:00:00Z`
          : requestedStartDateUtc
      )
    : NaN;
  const targetStartMs = Number.isFinite(parsedReqStartMs) ? parsedReqStartMs : null;

  const existingCache = seriesCache.get(cacheKey);
  const ttl = TWELVE_DATA_INTERVAL_TTL_MS[interval] ?? 180_000;
  const now = Date.now();
  const cacheAlreadyDeepEnough = Boolean(
    existingCache &&
      existingCache.candles.length > 0 &&
      (existingCache.candles.length >= Math.floor(requestedTargetBars * 0.95) ||
        (targetStartMs !== null && existingCache.candles[0].timestamp <= targetStartMs)) &&
      !options.forceRefresh &&
      now - existingCache.fetchedAtEpochMs < Math.max(ttl, 300_000)
  );

  if (cacheAlreadyDeepEnough && existingCache) {
    usageStats.cacheHits += 1;
    const latestCachedTs = existingCache.candles[existingCache.candles.length - 1]?.datetimeUtc ?? null;
    const logEntry = recordStructuredRequestLog({
      symbol,
      timeframe: tfCode,
      endpointCategory: 'TIME_SERIES',
      httpStatus: 200,
      providerResponseStatus: 'history_cache_hit',
      returnedCandleCount: existingCache.candles.length,
      dataTimestamp: latestCachedTs,
      cacheStatus: 'HIT',
      diagnosticErrorCategory: null,
      errorMessage: null,
      latencyMs: 0,
    });
    return {
      ok: true,
      fromCache: true,
      symbol,
      interval,
      candles: existingCache.candles,
      currencyBase: existingCache.currencyBase,
      currencyQuote: existingCache.currencyQuote,
      instrumentType: existingCache.instrumentType,
      exchange: existingCache.exchange,
      exchangeTimezone: existingCache.exchangeTimezone,
      rawLatestDatetime: existingCache.rawLatestDatetime,
      hasReliableVolume: existingCache.hasReliableVolume,
      fetchedAtUtc: existingCache.fetchedAtUtc,
      fetchedAtEpochMs: existingCache.fetchedAtEpochMs,
      errorCategory: null,
      diagnosticErrorCategory: null,
      errorMessage: null,
      retryAfterSeconds: null,
      requestLog: logEntry,
      pagesFetched: 0,
      providerMaxPerRequest: MAX_DEEP_FETCH_OUTPUTSIZE,
      maxSupportedPages: MAX_PAGINATED_HISTORY_PAGES,
      requestedTargetBars,
      requestedStartDateUtc,
      paginationStatus: 'CACHED',
      paginationNote: `Reused ${existingCache.candles.length} cached verified ${tfCode} candles without consuming additional Twelve Data credits.`,
    };
  }

  // Page 1: ensure head of series up to 5,000 bars is fetched/cached cleanly
  const firstPageSize = Math.min(requestedTargetBars, MAX_DEEP_FETCH_OUTPUTSIZE);
  const headOutcome = await fetchTwelveDataSeries(
    symbol,
    interval,
    Boolean(options.forceRefresh),
    firstPageSize
  );

  if (!headOutcome.ok || headOutcome.candles.length === 0) {
    return {
      ...headOutcome,
      pagesFetched: 0,
      providerMaxPerRequest: MAX_DEEP_FETCH_OUTPUTSIZE,
      maxSupportedPages: MAX_PAGINATED_HISTORY_PAGES,
      requestedTargetBars,
      requestedStartDateUtc,
      paginationStatus: 'ERROR',
      paginationNote:
        headOutcome.errorMessage ?? `Unable to retrieve initial historical ${tfCode} page from Twelve Data.`,
    };
  }

  let pagesFetched = headOutcome.fromCache ? 0 : 1;
  let workingCandles = [...headOutcome.candles];
  let paginationStatus: TwelvePaginationStatus = headOutcome.fromCache ? 'CACHED' : 'COMPLETE';
  let paginationNote = headOutcome.fromCache
    ? `Loaded ${workingCandles.length} cached ${tfCode} bars.`
    : `Fetched ${workingCandles.length} ${tfCode} bars (1 credit, Twelve Data max 5,000/call).`;

  const { apiKey } = resolveTwelveDataApiKey();
  const precision = inferPrecision(symbol);

  // Subsequent backward pages (`end_date = oldestBar.datetimeUtc`) when deeper history requested
  while (
    apiKey &&
    pagesFetched < requestedPages &&
    workingCandles.length < requestedTargetBars &&
    (targetStartMs === null || workingCandles[0].timestamp > targetStartMs)
  ) {
    // Respect Twelve Data Basic Free quota (never exhaust last 1 credit if another timeframe/chart needs room, or defer cleanly)
    const budget = checkLocalCreditBudget('CHART');
    if (!budget.allowed) {
      paginationStatus = 'PARTIAL_QUOTA';
      paginationNote = `Stopped historical pagination cleanly after ${workingCandles.length} ${tfCode} bars (${pagesFetched} page(s)): ${budget.reason}`;
      break;
    }

    const oldestBar = workingCandles[0];
    if (!oldestBar?.datetimeUtc) break;

    const prevEarliestMs = oldestBar.timestamp;
    const pageParams = {
      symbol,
      interval,
      outputsize: String(MAX_DEEP_FETCH_OUTPUTSIZE),
      end_date: oldestBar.datetimeUtc,
      timezone: 'UTC',
      order: 'ASC',
    };

    const pageRes = await callTwelveDataEndpoint('/time_series', pageParams, apiKey, 'CHART');
    if (!pageRes.ok) {
      paginationStatus = pageRes.errorCategory === 'RATE_LIMIT_REACHED' ? 'PARTIAL_QUOTA' : 'PARTIAL_ERROR';
      paginationNote = `Loaded ${workingCandles.length} ${tfCode} bars before pagination stopped: ${pageRes.errorMessage ?? 'API error'}`;
      break;
    }

    pagesFetched += 1;
    const rawValues = Array.isArray(pageRes.data.values) ? pageRes.data.values : [];
    const { candles: parsedOlder } = parseTwelveValuesToCandles(rawValues, interval, precision);
    const strictlyOlderCount = parsedOlder.filter((c) => c.timestamp < prevEarliestMs).length;

    if (strictlyOlderCount === 0) {
      paginationStatus = 'PROVIDER_EARLIEST_REACHED';
      paginationNote = `Provider returned 0 earlier ${tfCode} candles beyond ${oldestBar.datetimeUtc.slice(0, 10)}; loaded maximum available (${workingCandles.length} bars).`;
      break;
    }

    workingCandles = mergeIncrementalCandles(workingCandles, parsedOlder, interval);

    const updatedCache = seriesCache.get(cacheKey);
    const refreshedEntry: CachedTwelveSeries = {
      symbol,
      interval,
      candles: workingCandles,
      fetchedAtEpochMs: updatedCache?.fetchedAtEpochMs ?? Date.now(),
      fetchedAtUtc: updatedCache?.fetchedAtUtc ?? formatUtcHms(new Date()),
      currencyBase: headOutcome.currencyBase,
      currencyQuote: headOutcome.currencyQuote,
      instrumentType: headOutcome.instrumentType,
      exchange: headOutcome.exchange,
      exchangeTimezone: headOutcome.exchangeTimezone,
      rawLatestDatetime: headOutcome.rawLatestDatetime,
      hasReliableVolume: headOutcome.hasReliableVolume,
    };
    seriesCache.set(cacheKey, refreshedEntry);

    recordStructuredRequestLog({
      requestId: pageRes.requestId,
      symbol,
      timeframe: tfCode,
      endpointCategory: 'TIME_SERIES',
      httpStatus: pageRes.httpStatus,
      providerResponseStatus: pageRes.providerResponseStatus,
      returnedCandleCount: workingCandles.length,
      dataTimestamp: workingCandles[0]?.datetimeUtc ?? null,
      cacheStatus: 'MISS',
      diagnosticErrorCategory: null,
      errorMessage: null,
      latencyMs: pageRes.latencyMs,
    });

    paginationStatus = 'COMPLETE';
    paginationNote = `Paginated ${pagesFetched} page(s) (${workingCandles.length} verified ${tfCode} bars from ${workingCandles[0]?.datetimeUtc.slice(0, 16) ?? '—'} to ${workingCandles[workingCandles.length - 1]?.datetimeUtc.slice(0, 16) ?? '—'} UTC).`;
  }

  if (
    targetStartMs !== null &&
    workingCandles.length > 0 &&
    workingCandles[0].timestamp > targetStartMs &&
    paginationStatus === 'COMPLETE'
  ) {
    paginationNote = `Loaded ${workingCandles.length} verified ${tfCode} bars (earliest ${workingCandles[0].datetimeUtc.slice(0, 10)}); requested start ${requestedStartDateUtc} exceeds current page cap (${requestedPages}×5,000 bars).`;
  }

  return {
    ...headOutcome,
    candles: workingCandles,
    pagesFetched,
    providerMaxPerRequest: MAX_DEEP_FETCH_OUTPUTSIZE,
    maxSupportedPages: MAX_PAGINATED_HISTORY_PAGES,
    requestedTargetBars,
    requestedStartDateUtc,
    paginationStatus,
    paginationNote,
  };
}

export async function runTwelveDataConnectionTests(): Promise<Record<string, unknown>> {
  const apiKey = getTwelveDataApiKey();
  const keySource = TWELVE_DATA_SECRET_NAME;

  if (!apiKey) {
    lastStatus = 'AUTHENTICATION_FAILED';
    return {
      provider: 'Twelve Data',
      baseUrl: TWELVE_DATA_BASE_URL,
      overallPass: false,
      keyConfigured: {
        passed: false,
        detail: TWELVE_DATA_MISSING_KEY_MESSAGE,
      },
      authentication: { passed: false, detail: 'Skipped — TWELVE_DATA_API_KEY: MISSING.' },
      symbolCheck: { passed: false, detail: 'Skipped — TWELVE_DATA_API_KEY: MISSING.' },
      timeframes: {
        H4: { passed: false, supported: false, detail: 'Skipped — missing API key.' },
        H1: { passed: false, supported: false, detail: 'Skipped — missing API key.' },
        M30: { passed: false, supported: false, detail: 'Skipped — missing API key.' },
        M15: { passed: false, supported: false, detail: 'Skipped — missing API key.' },
        M5: { passed: false, supported: false, detail: 'Skipped — missing API key.' },
      },
      apiUsage: getTwelveDataUsageMetrics(),
    };
  }

  // Avoid unnecessary `/api_usage` call: verify authentication via `/price?symbol=AAPL` and read credits from response headers
  const authRes = await verifyTwelveDataRestAuth('AAPL', { compareQueryIf401: true });
  const usageRes = {
    ok: authRes.authenticated,
    httpStatus: authRes.httpStatus ?? 502,
    errorCategory:
      authRes.classification === 'INVALID_OR_REJECTED_KEY'
        ? ('AUTHENTICATION_FAILED' as const)
        : authRes.classification === 'RATE_LIMIT_EXCEEDED'
          ? ('RATE_LIMIT_REACHED' as const)
          : authRes.classification === 'INSUFFICIENT_PLAN_PERMISSIONS'
            ? ('LIMITED_ACCESS' as const)
            : null,
    errorMessage: authRes.errorMessage,
  };

  const authentication = {
    passed: authRes.authenticated,
    httpStatus: authRes.httpStatus,
    plan: detectedPlan,
    creditsLimitPerMinute,
    creditsUsedToday: creditsUsedToday ?? appDailyRequestCount,
    creditsLimitPerDay,
    checkedSecretNames: keySource,
    detail: authRes.authenticated
      ? `Authenticated via ${authRes.authMethodUsed} using ${keySource} (${authRes.summary}).`
      : `${authRes.summary}${authRes.errorMessage ? ` — ${authRes.errorMessage}` : ''} (Checked secret: ${keySource})`,
  };

  // 2. Test XAU/USD required timeframes (D1, H4, H1, M30, M15, M5) sequentially, reusing warm cache first
  const testPlan: Array<{ code: string; interval: string }> = [
    { code: 'D1', interval: '1day' },
    { code: 'H4', interval: '4h' },
    { code: 'H1', interval: '1h' },
    { code: 'M30', interval: '30min' },
    { code: 'M15', interval: '15min' },
    { code: 'M5', interval: '5min' },
  ];

  const timeframeResults: Record<string, Record<string, unknown>> = {};
  let symbolVerified = false;
  let operationalCount = 0;

  for (let i = 0; i < testPlan.length; i++) {
    const { code, interval } = testPlan[i];
    if (!usageRes.ok && usageRes.errorCategory === 'AUTHENTICATION_FAILED') {
      timeframeResults[code] = {
        passed: false,
        supported: false,
        interval,
        detail: 'Skipped — authentication failed.',
      };
      continue;
    }

    // Reuse warm cached candles if already verified recently so repeated tests don't waste credits
    const warm = seriesCache.get(`XAU/USD_${interval}`);
    if (warm && warm.candles.length > 0 && Date.now() - warm.fetchedAtEpochMs < 180_000) {
      const latest = warm.candles[warm.candles.length - 1];
      verifiedTimeframes.add(code);
      restrictedTimeframes.delete(code);
      symbolVerified = true;
      operationalCount += 1;
      timeframeResults[code] = {
        passed: true,
        supported: true,
        fromCache: true,
        interval,
        candlesCount: warm.candles.length,
        latestDatetimeUtc: latest.datetimeUtc,
        latestOhlc: {
          open: latest.open,
          high: latest.high,
          low: latest.low,
          close: latest.close,
        },
        detail: `Operational (cached ${warm.candles.length} bars, latest close $${latest.close.toFixed(2)} @ ${latest.datetimeUtc} UTC).`,
      };
      continue;
    }

    if (i > 0) {
      await new Promise((r) => setTimeout(r, 150));
    }

    const res = await callTwelveDataEndpoint(
      '/time_series',
      {
        symbol: 'XAU/USD',
        interval,
        outputsize: '3',
        timezone: 'UTC',
        order: 'ASC',
      },
      apiKey
    );

    if (res.ok && Array.isArray(res.data.values) && res.data.values.length > 0) {
      const { candles } = parseTwelveValuesToCandles(res.data.values, interval, 2);
      if (candles.length > 0) {
        const latest = candles[candles.length - 1];
        verifiedTimeframes.add(code);
        restrictedTimeframes.delete(code);
        symbolVerified = true;
        operationalCount += 1;
        timeframeResults[code] = {
          passed: true,
          supported: true,
          fromCache: false,
          interval,
          candlesCount: candles.length,
          latestDatetimeUtc: latest.datetimeUtc,
          latestOhlc: {
            open: latest.open,
            high: latest.high,
            low: latest.low,
            close: latest.close,
          },
          detail: `Operational (${candles.length} real OHLC bars retrieved; latest close $${latest.close.toFixed(2)} @ ${latest.datetimeUtc} UTC).`,
        };
        continue;
      }
    }

    const errMsg = res.errorMessage ?? `Unable to retrieve XAU/USD ${code} (${interval}) candles.`;
    if (res.errorCategory === 'LIMITED_ACCESS') {
      restrictedTimeframes.set(code, errMsg);
    }
    timeframeResults[code] = {
      passed: false,
      supported: false,
      interval,
      errorCategory: res.errorCategory ?? 'DATA_UNAVAILABLE',
      detail: errMsg,
    };
  }

  return {
    provider: 'Twelve Data',
    baseUrl: TWELVE_DATA_BASE_URL,
    overallPass: Boolean(authentication.passed && operationalCount > 0),
    keyConfigured: {
      passed: true,
      detail: `Server secret loaded via ${keySource} (never exposed to browser).`,
    },
    authentication,
    symbolCheck: {
      passed: symbolVerified,
      symbol: 'XAU/USD',
      operationalTimeframes: operationalCount,
      detail: symbolVerified
        ? `XAU/USD verified on Twelve Data across ${operationalCount}/${testPlan.length} intraday timeframes.`
        : 'XAU/USD could not be retrieved on Twelve Data under current credentials/subscription.',
    },
    timeframes: timeframeResults,
    apiUsage: getTwelveDataUsageMetrics(),
  };
}

export interface TwelveDataDiagnosticProbeResult {
  provider: 'Twelve Data';
  endpointTested: string;
  authHeaderUsed: 'Authorization: apikey';
  keyConfigured: boolean;
  keySource: string | null;
  httpStatus: number;
  ok: boolean;
  latencyMs: number;
  fromCache: boolean;
  latestPrice: number | null;
  latestCandleUtc: string | null;
  plan: string | null;
  statusLabel: ProviderHealthStatus;
  detail: string;
  testedAtUtc: string;
}

export async function probeTwelveDataDiagnostic(): Promise<TwelveDataDiagnosticProbeResult> {
  const startMs = Date.now();
  const apiKey = getTwelveDataApiKey();
  const keySource = TWELVE_DATA_SECRET_NAME;

  if (!apiKey) {
    const latencyMs = Date.now() - startMs;
    console.warn(
      `[ProviderDiagnostic] Twelve Data | TWELVE_DATA_API_KEY: MISSING | status=401 | latency=${latencyMs}ms`
    );
    return {
      provider: 'Twelve Data',
      endpointTested: 'https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=4h&outputsize=3',
      authHeaderUsed: 'Authorization: apikey',
      keyConfigured: false,
      keySource: null,
      httpStatus: 401,
      ok: false,
      latencyMs,
      fromCache: false,
      latestPrice: null,
      latestCandleUtc: null,
      plan: detectedPlan,
      statusLabel: 'AUTHENTICATION_FAILED',
      detail: TWELVE_DATA_MISSING_KEY_MESSAGE,
      testedAtUtc: new Date().toISOString(),
    };
  }

  const queryParams = {
    symbol: 'XAU/USD',
    interval: '4h',
    outputsize: '3',
    timezone: 'UTC',
    order: 'ASC',
  };

  const res = await callTwelveDataEndpoint('/time_series', queryParams, apiKey);

  const latencyMs = Date.now() - startMs;
  let latestPrice: number | null = null;
  let latestCandleUtc: string | null = null;

  if (res.ok && Array.isArray(res.data.values) && res.data.values.length > 0) {
    const { candles } = parseTwelveValuesToCandles(res.data.values, '4h', 2);
    if (candles.length > 0) {
      const latest = candles[candles.length - 1];
      latestPrice = latest.close;
      latestCandleUtc = latest.datetimeUtc;
      verifiedTimeframes.add('H4');
    }
  }

  const snap = getTwelveDataProviderSnapshot();
  const detail = res.ok
    ? `HTTP ${res.httpStatus} OK via Authorization: apikey (${keySource}) — XAU/USD H4 close = $${latestPrice !== null ? latestPrice.toFixed(2) : 'n/a'} @ ${latestCandleUtc ?? 'UTC'}`
    : `HTTP ${res.httpStatus} via Authorization: apikey (${keySource}) — ${res.errorMessage ?? 'Upstream error'}`;

  console.info(
    `[ProviderDiagnostic] Twelve Data | secret=${keySource} | status=${res.httpStatus} | latency=${latencyMs}ms | ok=${res.ok} | detail=${detail}`
  );

  return {
    provider: 'Twelve Data',
    endpointTested: 'https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=4h&outputsize=3',
    authHeaderUsed: 'Authorization: apikey',
    keyConfigured: true,
    keySource,
    httpStatus: res.httpStatus,
    ok: res.ok,
    latencyMs,
    fromCache: false,
    latestPrice,
    latestCandleUtc,
    plan: detectedPlan,
    statusLabel: snap.status,
    detail,
    testedAtUtc: new Date().toISOString(),
  };
}

export interface TwelveDataSymbolSearchItem {
  symbol: string;
  instrumentName: string;
  instrumentType: string;
  exchange: string;
  country: string;
  currency: string;
  category: 'METALS' | 'FOREX' | 'CRYPTO' | 'STOCKS' | 'INDICES' | 'BONDS';
}

const symbolSearchCache = new Map<
  string,
  { items: TwelveDataSymbolSearchItem[]; fetchedAtMs: number }
>();
const SYMBOL_SEARCH_TTL_MS = 300_000;

function mapTwelveInstrumentTypeToCategory(
  instrumentType: string,
  symbol: string
): 'METALS' | 'FOREX' | 'CRYPTO' | 'STOCKS' | 'INDICES' | 'BONDS' {
  const upperSym = symbol.toUpperCase();
  const lowerType = instrumentType.toLowerCase();
  if (/^(XAU|XAG|XPT|XPD)\//i.test(upperSym) || lowerType.includes('metal')) return 'METALS';
  if (lowerType.includes('digital currency') || lowerType.includes('crypto')) return 'CRYPTO';
  if (lowerType.includes('physical currency') || lowerType.includes('forex')) return 'FOREX';
  if (lowerType.includes('etf') || lowerType.includes('index')) return 'INDICES';
  if (lowerType.includes('bond')) return 'BONDS';
  return 'STOCKS';
}

export async function searchTwelveDataSymbols(
  rawQuery: string
): Promise<{
  ok: boolean;
  query: string;
  items: TwelveDataSymbolSearchItem[];
  fromCache: boolean;
  errorMessage: string | null;
}> {
  const cleaned = rawQuery.trim().replace(/[^A-Za-z0-9/.\-\s]/g, '').slice(0, 40);
  if (!cleaned) {
    return {
      ok: true,
      query: '',
      items: [],
      fromCache: false,
      errorMessage: null,
    };
  }

  const cacheKey = cleaned.toUpperCase();
  const cached = symbolSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAtMs < SYMBOL_SEARCH_TTL_MS) {
    usageStats.cacheHits += 1;
    return {
      ok: true,
      query: cleaned,
      items: cached.items,
      fromCache: true,
      errorMessage: null,
    };
  }

  const apiKey = getTwelveDataApiKey();
  if (!apiKey) {
    return {
      ok: false,
      query: cleaned,
      items: [],
      fromCache: false,
      errorMessage: TWELVE_DATA_MISSING_KEY_MESSAGE,
    };
  }

  const res = await callTwelveDataEndpoint(
    '/symbol_search',
    { symbol: cleaned, outputsize: '20' },
    apiKey
  );

  if (!res.ok) {
    return {
      ok: false,
      query: cleaned,
      items: [],
      fromCache: false,
      errorMessage: res.errorMessage ?? 'Symbol search failed on Twelve Data.',
    };
  }

  const rawData = Array.isArray(res.data.data) ? res.data.data : [];
  const dedup = new Map<string, TwelveDataSymbolSearchItem>();

  for (const row of rawData) {
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const sym = typeof obj.symbol === 'string' ? obj.symbol.trim().toUpperCase() : '';
    if (!sym || dedup.has(sym)) continue;

    const instName =
      typeof obj.instrument_name === 'string' && obj.instrument_name.trim()
        ? obj.instrument_name.trim()
        : sym;
    const instType =
      typeof obj.instrument_type === 'string' ? obj.instrument_type.trim() : 'Common Stock';
    const exchange = typeof obj.exchange === 'string' ? obj.exchange.trim() : '';
    const country = typeof obj.country === 'string' ? obj.country.trim() : '';
    const currency = typeof obj.currency === 'string' ? obj.currency.trim() : 'USD';

    dedup.set(sym, {
      symbol: sym,
      instrumentName: instName,
      instrumentType: instType,
      exchange,
      country,
      currency,
      category: mapTwelveInstrumentTypeToCategory(instType, sym),
    });
  }

  const items = Array.from(dedup.values()).slice(0, 16);
  symbolSearchCache.set(cacheKey, { items, fetchedAtMs: Date.now() });

  return {
    ok: true,
    query: cleaned,
    items,
    fromCache: false,
    errorMessage: null,
  };
}

export interface TwelveDataQuoteResult {
  ok: boolean;
  symbol: string;
  name: string | null;
  exchange: string | null;
  currency: string | null;
  price: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  previousClose: number | null;
  change: number | null;
  percentChange: number | null;
  timestampUtc: string | null;
  fromCache: boolean;
  errorCategory: TwelveUpstreamResult['errorCategory'];
  errorMessage: string | null;
}

const quoteCache = new Map<string, { result: TwelveDataQuoteResult; fetchedAtMs: number }>();
const QUOTE_TTL_MS = 30_000;

export async function fetchTwelveDataQuote(rawSymbol: string): Promise<TwelveDataQuoteResult> {
  const symbol = rawSymbol.trim().toUpperCase().replace(/[^A-Za-z0-9/._-]/g, '').slice(0, 24);
  if (!symbol) {
    return {
      ok: false,
      symbol: '',
      name: null,
      exchange: null,
      currency: null,
      price: null,
      open: null,
      high: null,
      low: null,
      previousClose: null,
      change: null,
      percentChange: null,
      timestampUtc: null,
      fromCache: false,
      errorCategory: 'DATA_UNAVAILABLE',
      errorMessage: 'Invalid symbol.',
    };
  }

  const cached = quoteCache.get(symbol);
  if (cached && Date.now() - cached.fetchedAtMs < QUOTE_TTL_MS) {
    usageStats.cacheHits += 1;
    return { ...cached.result, fromCache: true };
  }

  const apiKey = getTwelveDataApiKey();
  if (!apiKey) {
    return {
      ok: false,
      symbol,
      name: null,
      exchange: null,
      currency: null,
      price: null,
      open: null,
      high: null,
      low: null,
      previousClose: null,
      change: null,
      percentChange: null,
      timestampUtc: null,
      fromCache: false,
      errorCategory: 'AUTHENTICATION_FAILED',
      errorMessage: TWELVE_DATA_MISSING_KEY_MESSAGE,
    };
  }

  const res = await callTwelveDataEndpoint('/quote', { symbol }, apiKey);
  if (!res.ok) {
    return {
      ok: false,
      symbol,
      name: null,
      exchange: null,
      currency: null,
      price: null,
      open: null,
      high: null,
      low: null,
      previousClose: null,
      change: null,
      percentChange: null,
      timestampUtc: null,
      fromCache: false,
      errorCategory: res.errorCategory,
      errorMessage: res.errorMessage ?? `Unable to retrieve quote for ${symbol}.`,
    };
  }

  const d = res.data;
  const numOrNull = (val: unknown): number | null => {
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };
  const closeVal = numOrNull(d.close);
  const tsVal = numOrNull(d.timestamp);

  const out: TwelveDataQuoteResult = {
    ok: closeVal !== null && closeVal > 0,
    symbol,
    name: typeof d.name === 'string' ? d.name : null,
    exchange: typeof d.exchange === 'string' ? d.exchange : null,
    currency: typeof d.currency === 'string' ? d.currency : null,
    price: closeVal,
    open: numOrNull(d.open),
    high: numOrNull(d.high),
    low: numOrNull(d.low),
    previousClose: numOrNull(d.previous_close),
    change: numOrNull(d.change),
    percentChange: numOrNull(d.percent_change),
    timestampUtc: tsVal ? new Date(tsVal * 1000).toISOString() : new Date().toISOString(),
    fromCache: false,
    errorCategory: closeVal !== null && closeVal > 0 ? null : 'DATA_UNAVAILABLE',
    errorMessage:
      closeVal !== null && closeVal > 0 ? null : `No valid price returned for ${symbol}.`,
  };

  if (out.ok) {
    quoteCache.set(symbol, { result: out, fetchedAtMs: Date.now() });
  }
  return out;
}

export interface WebSocketSymbolDiagnostic {
  symbol: 'AAPL' | 'XAU/USD';
  subscriptionSent: boolean;
  subscriptionRequestPayload: string;
  subscriptionAccepted: boolean;
  subscriptionStatus: 'ACCEPTED' | 'REJECTED' | 'NO_RESPONSE' | 'CONNECTION_CLOSED_BEFORE_TEST';
  completeSubscriptionResponse: Record<string, unknown> | null;
  rawSubscriptionResponseText: string | null;
  rejectionReason: string | null;
  priceEventsReceivedCount: number;
  lastReceivedPrice: number | null;
  lastReceivedTimestamp: number | null;
  lastReceivedTimestampUtc: string | null;
  samplePriceEvent: Record<string, unknown> | null;
}

export interface TwelveDataWebSocketDiagnosticReport {
  provider: 'Twelve Data WebSocket';
  endpointUrlRedacted: string;
  singleConnectionEnforced: true;
  keyConfigured: boolean;
  keySource: string | null;
  detectedPlan: string | null;
  overallSuccess: boolean;
  connectionStatus: 'CONNECTED' | 'CLOSED_BY_SERVER' | 'CONNECTION_FAILED' | 'MISSING_API_KEY';
  authenticationStatus: 'AUTHENTICATED' | 'AUTHENTICATION_FAILED' | 'PLAN_RESTRICTED' | 'UNKNOWN';
  aaplSubscriptionStatus: string;
  xauUsdSubscriptionStatus: string;
  lastReceivedPrice: number | null;
  lastReceivedSymbol: string | null;
  lastReceivedTimestamp: number | null;
  lastReceivedTimestampUtc: string | null;
  totalPriceEventsReceived: number;
  exactErrorMessages: string[];
  wsCloseCode: number | null;
  wsCloseReason: string | null;
  aaplTest: WebSocketSymbolDiagnostic;
  xauUsdTest: WebSocketSymbolDiagnostic;
  allCapturedMessages: Array<{
    phase: 'CONNECT' | 'AAPL_TEST' | 'XAU_USD_TEST';
    receivedAtUtc: string;
    elapsedMs: number;
    eventType: string;
    rawPayload: Record<string, unknown> | string;
  }>;
  rootCauseDiagnosis: string;
  planRestrictionAnalysis: string;
  testedAtUtc: string;
  durationMs: number;
}

let inFlightWsDiagnostic: Promise<TwelveDataWebSocketDiagnosticReport> | null = null;

export async function runTwelveDataWebSocketDiagnostic(): Promise<TwelveDataWebSocketDiagnosticReport> {
  if (inFlightWsDiagnostic) {
    return inFlightWsDiagnostic;
  }

  const work = (async (): Promise<TwelveDataWebSocketDiagnosticReport> => {
    const startMs = Date.now();
    const apiKey = getTwelveDataApiKey();
    const keySource = TWELVE_DATA_SECRET_NAME;
    const endpointUrlRedacted = TWELVE_DATA_WS_URL_REDACTED;

    const emptySymbolDiag = (symbol: 'AAPL' | 'XAU/USD'): WebSocketSymbolDiagnostic => ({
      symbol,
      subscriptionSent: false,
      subscriptionRequestPayload: JSON.stringify({
        action: 'subscribe',
        params: { symbols: symbol },
      }),
      subscriptionAccepted: false,
      subscriptionStatus: 'NO_RESPONSE',
      completeSubscriptionResponse: null,
      rawSubscriptionResponseText: null,
      rejectionReason: null,
      priceEventsReceivedCount: 0,
      lastReceivedPrice: null,
      lastReceivedTimestamp: null,
      lastReceivedTimestampUtc: null,
      samplePriceEvent: null,
    });

    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      return {
        provider: 'Twelve Data WebSocket',
        endpointUrlRedacted,
        singleConnectionEnforced: true,
        keyConfigured: Boolean(apiKey),
        keySource: apiKey ? keySource : null,
        detectedPlan: detectedPlan ?? 'Basic (Free • 8 credits/min, 800/day)',
        overallSuccess: false,
        connectionStatus: 'CONNECTION_FAILED',
        authenticationStatus: 'UNKNOWN',
        aaplSubscriptionStatus: 'SUSPENDED (WebSocket testing disabled during REST-only phase)',
        xauUsdSubscriptionStatus: 'SUSPENDED (WebSocket testing disabled during REST-only phase)',
        lastReceivedPrice: null,
        lastReceivedSymbol: null,
        lastReceivedTimestamp: null,
        lastReceivedTimestampUtc: null,
        totalPriceEventsReceived: 0,
        exactErrorMessages: [
          'Twelve Data WebSocket integration is temporarily suspended while REST-only integration is stabilized.',
        ],
        wsCloseCode: null,
        wsCloseReason: 'Suspended during REST-only phase',
        aaplTest: emptySymbolDiag('AAPL'),
        xauUsdTest: emptySymbolDiag('XAU/USD'),
        allCapturedMessages: [],
        rootCauseDiagnosis:
          'WebSocket testing is intentionally suspended during the REST-only phase. Zero WebSocket connections were attempted.',
        planRestrictionAnalysis:
          'Existing WebSocket code remains intact and can be re-enabled once REST API integration is verified.',
        testedAtUtc: new Date().toISOString(),
        durationMs: Date.now() - startMs,
      };
    }

    if (!apiKey) {
      return {
        provider: 'Twelve Data WebSocket',
        endpointUrlRedacted,
        singleConnectionEnforced: true,
        keyConfigured: false,
        keySource: null,
        detectedPlan: detectedPlan ?? 'Basic',
        overallSuccess: false,
        connectionStatus: 'MISSING_API_KEY',
        authenticationStatus: 'AUTHENTICATION_FAILED',
        aaplSubscriptionStatus: 'NOT_TESTED (TWELVE_DATA_API_KEY: MISSING)',
        xauUsdSubscriptionStatus: 'NOT_TESTED (TWELVE_DATA_API_KEY: MISSING)',
        lastReceivedPrice: null,
        lastReceivedSymbol: null,
        lastReceivedTimestamp: null,
        lastReceivedTimestampUtc: null,
        totalPriceEventsReceived: 0,
        exactErrorMessages: [TWELVE_DATA_MISSING_KEY_MESSAGE],
        wsCloseCode: null,
        wsCloseReason: null,
        aaplTest: emptySymbolDiag('AAPL'),
        xauUsdTest: emptySymbolDiag('XAU/USD'),
        allCapturedMessages: [],
        rootCauseDiagnosis: TWELVE_DATA_MISSING_KEY_MESSAGE,
        planRestrictionAnalysis:
          'Cannot evaluate plan restrictions without TWELVE_DATA_API_KEY configured in your deployment environment variables (Railway Variables or local .env).',
        testedAtUtc: new Date().toISOString(),
        durationMs: Date.now() - startMs,
      };
    }

    // Fetch current plan metadata if not yet populated
    if (!detectedPlan) {
      try {
        const usageRes = await callTwelveDataEndpoint('/api_usage', {}, apiKey);
        if (usageRes.ok) {
          const planLimit = Number(usageRes.data.plan_limit);
          if (typeof usageRes.data.plan_category === 'string' && usageRes.data.plan_category) {
            detectedPlan = usageRes.data.plan_category;
          } else if (Number.isFinite(planLimit)) {
            detectedPlan = planLimit <= 8 ? 'Basic (Free / 8 credits/min)' : `Paid (${planLimit}/min)`;
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const aaplTest = emptySymbolDiag('AAPL');
    const xauUsdTest = emptySymbolDiag('XAU/USD');
    const exactErrorMessages: string[] = [];
    const allCapturedMessages: TwelveDataWebSocketDiagnosticReport['allCapturedMessages'] = [];

    let connectionStatus: TwelveDataWebSocketDiagnosticReport['connectionStatus'] = 'CONNECTION_FAILED';
    let authenticationStatus: TwelveDataWebSocketDiagnosticReport['authenticationStatus'] = 'UNKNOWN';
    let wsCloseCode: number | null = null;
    let wsCloseReason: string | null = null;
    let lastReceivedPrice: number | null = null;
    let lastReceivedSymbol: string | null = null;
    let lastReceivedTimestamp: number | null = null;
    let lastReceivedTimestampUtc: string | null = null;
    let totalPriceEventsReceived = 0;

    await new Promise<void>((resolve) => {
      let currentPhase: 'CONNECT' | 'AAPL_TEST' | 'XAU_USD_TEST' = 'CONNECT';
      let resolved = false;
      let aaplPhaseTimer: ReturnType<typeof setTimeout> | null = null;
      let xauPhaseTimer: ReturnType<typeof setTimeout> | null = null;
      let hardTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

      const wsUrl = getTwelveDataWsUrl(apiKey);
      let ws: WebSocket;

      const finish = () => {
        if (resolved) return;
        resolved = true;
        if (aaplPhaseTimer) clearTimeout(aaplPhaseTimer);
        if (xauPhaseTimer) clearTimeout(xauPhaseTimer);
        if (hardTimeoutTimer) clearTimeout(hardTimeoutTimer);
        try {
          if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
            ws.close(1000, 'Isolated WebSocket diagnostic complete');
          }
        } catch {
          // Ignore close errors
        }
        resolve();
      };

      const startXauUsdTest = () => {
        if (resolved) return;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          xauUsdTest.subscriptionStatus = 'CONNECTION_CLOSED_BEFORE_TEST';
          xauUsdTest.rejectionReason =
            'WebSocket connection was already closed by the server before XAU/USD subscription could be sent.';
          finish();
          return;
        }
        currentPhase = 'XAU_USD_TEST';
        xauUsdTest.subscriptionSent = true;
        try {
          ws.send(xauUsdTest.subscriptionRequestPayload);
        } catch (err) {
          const msg = sanitizeTwelveError(
            err instanceof Error ? err.message : 'Failed sending XAU/USD subscription frame.',
            apiKey
          );
          exactErrorMessages.push(`XAU/USD send error: ${msg}`);
          xauUsdTest.subscriptionStatus = 'REJECTED';
          xauUsdTest.rejectionReason = msg;
          finish();
          return;
        }

        // Observe XAU/USD subscription response & potential price ticks for 4.2 seconds
        xauPhaseTimer = setTimeout(() => {
          finish();
        }, 4200);
      };

      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        const msg = sanitizeTwelveError(
          err instanceof Error ? err.message : 'Failed to instantiate WebSocket connection.',
          apiKey
        );
        exactErrorMessages.push(msg);
        connectionStatus = 'CONNECTION_FAILED';
        finish();
        return;
      }

      hardTimeoutTimer = setTimeout(() => {
        finish();
      }, 11_000);

      ws.addEventListener('open', () => {
        connectionStatus = 'CONNECTED';
        currentPhase = 'AAPL_TEST';
        aaplTest.subscriptionSent = true;
        try {
          ws.send(aaplTest.subscriptionRequestPayload);
        } catch (err) {
          const msg = sanitizeTwelveError(
            err instanceof Error ? err.message : 'Failed sending AAPL subscription frame.',
            apiKey
          );
          exactErrorMessages.push(`AAPL send error: ${msg}`);
          aaplTest.subscriptionStatus = 'REJECTED';
          aaplTest.rejectionReason = msg;
          finish();
          return;
        }

        // Wait 4.2 seconds during AAPL test to capture subscription status + any actual price ticks, then run XAU/USD test
        aaplPhaseTimer = setTimeout(() => {
          startXauUsdTest();
        }, 4200);
      });

      ws.addEventListener('message', (event) => {
        const rawText = sanitizeTwelveError(String(event.data ?? ''), apiKey);
        let parsed: Record<string, unknown> | null = null;
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }

        const eventType =
          parsed && typeof parsed.event === 'string'
            ? parsed.event
            : parsed && typeof parsed.status === 'string'
              ? `status:${parsed.status}`
              : 'message';

        allCapturedMessages.push({
          phase: currentPhase,
          receivedAtUtc: new Date().toISOString(),
          elapsedMs: Date.now() - startMs,
          eventType,
          rawPayload: parsed ?? rawText,
        });

        if (!parsed) {
          return;
        }

        // Check for top-level authentication or plan error event
        const statusStr = typeof parsed.status === 'string' ? parsed.status.toLowerCase() : '';
        const messagesArr = Array.isArray(parsed.messages)
          ? parsed.messages.map((m) => sanitizeTwelveError(String(m), apiKey)).filter(Boolean)
          : [];
        const singleMsg =
          typeof parsed.message === 'string'
            ? sanitizeTwelveError(parsed.message, apiKey)
            : typeof parsed.error === 'string'
              ? sanitizeTwelveError(parsed.error, apiKey)
              : null;

        if (singleMsg && statusStr === 'error') {
          exactErrorMessages.push(singleMsg);
        }
        for (const m of messagesArr) {
          if (!exactErrorMessages.includes(m)) {
            exactErrorMessages.push(m);
          }
        }

        // Handle subscribe-status response
        if (parsed.event === 'subscribe-status') {
          const targetTest = currentPhase === 'XAU_USD_TEST' ? xauUsdTest : aaplTest;
          const targetSymbol = targetTest.symbol;

          targetTest.completeSubscriptionResponse = parsed;
          targetTest.rawSubscriptionResponseText = rawText;

          const successList = Array.isArray(parsed.success) ? parsed.success : [];
          const failsList = Array.isArray(parsed.fails) ? parsed.fails : [];

          const matchedSuccess = successList.some((item) => {
            if (!item || typeof item !== 'object') return false;
            const sym = String((item as Record<string, unknown>).symbol ?? '').toUpperCase();
            return sym === targetSymbol.toUpperCase();
          });

          const matchedFail = failsList.find((item) => {
            if (!item || typeof item !== 'object') return false;
            const sym = String((item as Record<string, unknown>).symbol ?? '').toUpperCase();
            return !sym || sym === targetSymbol.toUpperCase();
          }) as Record<string, unknown> | undefined;

          if (matchedSuccess && statusStr === 'ok') {
            targetTest.subscriptionAccepted = true;
            targetTest.subscriptionStatus = 'ACCEPTED';
            authenticationStatus = 'AUTHENTICATED';
          } else {
            targetTest.subscriptionAccepted = false;
            targetTest.subscriptionStatus = 'REJECTED';

            // Extract exact rejection reason from fails[], messages[], or message
            const failReasons: string[] = [];
            if (matchedFail) {
              const failMsg =
                typeof matchedFail.message === 'string'
                  ? matchedFail.message
                  : typeof matchedFail.reason === 'string'
                    ? matchedFail.reason
                    : JSON.stringify(matchedFail);
              failReasons.push(sanitizeTwelveError(failMsg, apiKey));
            } else if (failsList.length > 0) {
              for (const f of failsList) {
                if (f && typeof f === 'object') {
                  const fObj = f as Record<string, unknown>;
                  const fMsg =
                    typeof fObj.message === 'string'
                      ? `${fObj.symbol ? `${fObj.symbol}: ` : ''}${fObj.message}`
                      : JSON.stringify(fObj);
                  failReasons.push(sanitizeTwelveError(fMsg, apiKey));
                } else if (typeof f === 'string') {
                  failReasons.push(sanitizeTwelveError(f, apiKey));
                }
              }
            }
            if (messagesArr.length > 0) {
              failReasons.push(...messagesArr);
            }
            if (singleMsg) {
              failReasons.push(singleMsg);
            }

            const combinedReason =
              failReasons.length > 0
                ? Array.from(new Set(failReasons)).join(' | ')
                : `Subscription rejected with status="${parsed.status ?? 'error'}" and empty success list (fails: ${JSON.stringify(failsList)}).`;

            targetTest.rejectionReason = combinedReason;
            if (!exactErrorMessages.includes(`${targetSymbol}: ${combinedReason}`)) {
              exactErrorMessages.push(`${targetSymbol}: ${combinedReason}`);
            }

            if (/apikey|api key|unauthorized|invalid key/i.test(combinedReason)) {
              authenticationStatus = 'AUTHENTICATION_FAILED';
            } else if (
              /plan|pro|grow|ultra|enterprise|basic|free|trial|upgrade|not available|permission|forbidden/i.test(
                combinedReason
              )
            ) {
              if (authenticationStatus !== 'AUTHENTICATED') {
                authenticationStatus = 'PLAN_RESTRICTED';
              }
            } else if (authenticationStatus === 'UNKNOWN') {
              authenticationStatus = 'AUTHENTICATED';
            }
          }
        } else if (parsed.event === 'price') {
          // Actual live price event arrived!
          authenticationStatus = 'AUTHENTICATED';
          const sym = String(parsed.symbol ?? '').toUpperCase();
          const priceVal = Number(parsed.price);
          const tsRaw = Number(parsed.timestamp);
          const tsSec = Number.isFinite(tsRaw) && tsRaw > 0 ? tsRaw : Math.floor(Date.now() / 1000);
          const tsUtc = new Date(tsSec * 1000).toISOString();

          if (Number.isFinite(priceVal) && priceVal > 0) {
            totalPriceEventsReceived += 1;
            lastReceivedPrice = priceVal;
            lastReceivedSymbol = sym || null;
            lastReceivedTimestamp = tsSec;
            lastReceivedTimestampUtc = tsUtc;

            const targetTest = sym === 'XAU/USD' ? xauUsdTest : sym === 'AAPL' ? aaplTest : null;
            if (targetTest) {
              targetTest.priceEventsReceivedCount += 1;
              targetTest.lastReceivedPrice = priceVal;
              targetTest.lastReceivedTimestamp = tsSec;
              targetTest.lastReceivedTimestampUtc = tsUtc;
              if (!targetTest.samplePriceEvent) {
                targetTest.samplePriceEvent = parsed;
              }
            }
          }
        } else if (statusStr === 'error' || parsed.event === 'error') {
          const errDetail =
            singleMsg ||
            (messagesArr.length > 0 ? messagesArr.join(' | ') : JSON.stringify(parsed));
          const cleanErr = sanitizeTwelveError(errDetail, apiKey);
          if (!exactErrorMessages.includes(cleanErr)) {
            exactErrorMessages.push(cleanErr);
          }
          if (/apikey|api key|unauthorized|invalid/i.test(cleanErr)) {
            authenticationStatus = 'AUTHENTICATION_FAILED';
          } else if (/plan|pro|grow|ultra|basic|free|trial|upgrade|websocket/i.test(cleanErr)) {
            authenticationStatus = 'PLAN_RESTRICTED';
          }
        }
      });

      ws.addEventListener('error', (errEv) => {
        const rawErr =
          (errEv as unknown as { message?: string })?.message ||
          'WebSocket transport or handshake error occurred.';
        const cleanErr = sanitizeTwelveError(rawErr, apiKey);
        if (!exactErrorMessages.includes(cleanErr)) {
          exactErrorMessages.push(cleanErr);
        }
      });

      ws.addEventListener('close', (closeEv) => {
        wsCloseCode = closeEv.code;
        wsCloseReason = closeEv.reason
          ? sanitizeTwelveError(closeEv.reason, apiKey)
          : closeEv.code === 1000
            ? 'Normal closure (1000)'
            : `Closed with code ${closeEv.code}`;
        if (!resolved && closeEv.code !== 1000) {
          connectionStatus = 'CLOSED_BY_SERVER';
          const closeMsg = `WebSocket closed by server (code=${closeEv.code}, reason=${wsCloseReason})`;
          if (!exactErrorMessages.includes(closeMsg)) {
            exactErrorMessages.push(closeMsg);
          }
          finish();
        }
      });
    });

    // Format human-readable statuses for AAPL and XAU/USD
    const formatSubSummary = (diag: WebSocketSymbolDiagnostic): string => {
      if (diag.subscriptionStatus === 'ACCEPTED') {
        if (diag.priceEventsReceivedCount > 0) {
          return `ACCEPTED — ${diag.priceEventsReceivedCount} live price event(s) received (last: ${diag.lastReceivedPrice} @ ${diag.lastReceivedTimestampUtc})`;
        }
        return 'ACCEPTED (Subscription acknowledged by server, but 0 live price events arrived during observation window)';
      }
      if (diag.subscriptionStatus === 'REJECTED') {
        return `REJECTED — ${diag.rejectionReason ?? 'Subscription rejected by Twelve Data WebSocket server'}`;
      }
      if (diag.subscriptionStatus === 'CONNECTION_CLOSED_BEFORE_TEST') {
        return `SKIPPED / CLOSED — ${diag.rejectionReason ?? 'Connection closed before test'}`;
      }
      return 'NO_RESPONSE — No subscribe-status response received before timeout/close';
    };

    const aaplSubscriptionStatus = formatSubSummary(aaplTest);
    const xauUsdSubscriptionStatus = formatSubSummary(xauUsdTest);

    // CRITICAL REQUIREMENT: "Do not report success unless actual price events have been received."
    const overallSuccess = totalPriceEventsReceived > 0;

    // Build root-cause & plan restriction analysis
    let rootCauseDiagnosis = '';
    let planRestrictionAnalysis = '';

    if (aaplTest.subscriptionAccepted && !xauUsdTest.subscriptionAccepted) {
      rootCauseDiagnosis =
        `WebSocket transport and API key authentication succeeded (AAPL subscription was accepted), ` +
        `but XAU/USD was rejected by Twelve Data WebSocket with reason: "${xauUsdTest.rejectionReason ?? 'Plan/instrument restriction'}".`;
      planRestrictionAnalysis =
        `Twelve Data Basic (Free) plan only allows WebSocket streaming for a small set of trial symbols (such as AAPL, INFOSYS, TRP, QQQ, EUR/USD, BTC/USD, ETH/USD) or restricts real-time Forex/Precious Metals (XAU/USD) WebSocket streaming to paid tiers (Pro / Grow / Ultra). ` +
        `While the REST /time_series endpoint allows historical/intraday polling for XAU/USD on Basic (8 credits/min), real-time WebSocket streaming for XAU/USD requires a paid Twelve Data WebSocket plan.`;
    } else if (!aaplTest.subscriptionAccepted && !xauUsdTest.subscriptionAccepted) {
      rootCauseDiagnosis =
        `Both AAPL and XAU/USD WebSocket subscriptions failed or were rejected. ` +
        `Exact server error(s): ${exactErrorMessages.length > 0 ? exactErrorMessages.join(' ; ') : 'No subscription acceptance received.'}`;
      planRestrictionAnalysis =
        `On Twelve Data Basic plan, WebSocket access is either restricted to specific trial symbols or disabled on the account tier (${detectedPlan ?? 'Basic'}). ` +
        `Check the exact subscribe-status error payload above to verify whether WebSocket trial access is disabled or requires plan upgrade.`;
    } else if (aaplTest.subscriptionAccepted && xauUsdTest.subscriptionAccepted && totalPriceEventsReceived === 0) {
      rootCauseDiagnosis =
        `Both AAPL and XAU/USD subscriptions were accepted by Twelve Data (event="subscribe-status", status="ok"), ` +
        `but 0 live "price" events arrived during the diagnostic window. Because no actual price events were received, overall status is reported as UNSUCCESSFUL.`;
      planRestrictionAnalysis =
        `When subscribe-status returns "ok" without emitting "price" events, either the underlying market/exchange is currently between ticks/closed, or the Basic plan throttles/withholds live tick emission after handshake.`;
    } else if (xauUsdTest.subscriptionAccepted && xauUsdTest.priceEventsReceivedCount === 0 && aaplTest.priceEventsReceivedCount > 0) {
      rootCauseDiagnosis =
        `AAPL emitted ${aaplTest.priceEventsReceivedCount} live price event(s), confirming WebSocket streaming works for AAPL, ` +
        `whereas XAU/USD emitted 0 live price events (${xauUsdSubscriptionStatus}).`;
      planRestrictionAnalysis =
        `AAPL is included in Twelve Data's WebSocket trial symbol whitelist, whereas XAU/USD live tick streaming is restricted or silent on the Basic plan.`;
    } else {
      rootCauseDiagnosis =
        `WebSocket connected and received ${totalPriceEventsReceived} live price event(s) (AAPL: ${aaplTest.priceEventsReceivedCount}, XAU/USD: ${xauUsdTest.priceEventsReceivedCount}). ` +
        `Both AAPL and XAU/USD are accepted and streaming real-time ticks on your Twelve Data API key (${keySource}). ` +
        `Live tick prices were not appearing on the production chart because the application currently uses REST HTTP polling (/time_series every 120s with 60s–300s cache TTLs) and had not yet wired a WebSocket stream to the chart.`;
      planRestrictionAnalysis =
        `Active plan (${detectedPlan ?? 'Basic'}) accepted both AAPL (NASDAQ / COMMON_STOCK) and XAU/USD (COMMODITY / PRECIOUS_METAL) on a single WebSocket connection with 0 rejections.`;
    }

    const report: TwelveDataWebSocketDiagnosticReport = {
      provider: 'Twelve Data WebSocket',
      endpointUrlRedacted,
      singleConnectionEnforced: true,
      keyConfigured: true,
      keySource,
      detectedPlan: detectedPlan ?? 'Basic (Free / 8 credits/min)',
      overallSuccess,
      connectionStatus,
      authenticationStatus,
      aaplSubscriptionStatus,
      xauUsdSubscriptionStatus,
      lastReceivedPrice,
      lastReceivedSymbol,
      lastReceivedTimestamp,
      lastReceivedTimestampUtc,
      totalPriceEventsReceived,
      exactErrorMessages,
      wsCloseCode,
      wsCloseReason,
      aaplTest,
      xauUsdTest,
      allCapturedMessages,
      rootCauseDiagnosis,
      planRestrictionAnalysis,
      testedAtUtc: new Date().toISOString(),
      durationMs: Date.now() - startMs,
    };

    console.info(
      `[TwelveDataWebSocketDiagnostic] conn=${report.connectionStatus} | auth=${report.authenticationStatus} | AAPL=${report.aaplTest.subscriptionStatus} (ticks=${report.aaplTest.priceEventsReceivedCount}) | XAU/USD=${report.xauUsdTest.subscriptionStatus} (ticks=${report.xauUsdTest.priceEventsReceivedCount}) | overallSuccess=${report.overallSuccess}`
    );

    return report;
  })();

  inFlightWsDiagnostic = work;
  try {
    return await work;
  } finally {
    inFlightWsDiagnostic = null;
  }
}

// ============================================================================
// Controlled Authentication & Single-Instrument Streaming Verification
// ============================================================================

export type RestAuthClassification =
  | 'AUTHENTICATION_SUCCESSFUL'
  | 'INVALID_OR_REJECTED_KEY'
  | 'INSUFFICIENT_PLAN_PERMISSIONS'
  | 'RATE_LIMIT_EXCEEDED'
  | 'NETWORK_FAILURE'
  | 'MISSING_SECRET'
  | 'UNEXPECTED_RESPONSE';

export interface SingleRestAuthAttempt {
  method: 'GET';
  endpointRedacted: string;
  authMethodUsed: 'Authorization: apikey header only' | 'apikey query parameter only';
  queryParamsRedacted: Record<string, string>;
  httpStatus: number | null;
  latencyMs: number;
  authenticated: boolean;
  classification: RestAuthClassification;
  price: number | null;
  parsedResponse: Record<string, unknown> | null;
  errorMessage: string | null;
}

export interface TwelveDataRestAuthResult {
  attempted: boolean;
  authenticated: boolean;
  classification: RestAuthClassification;
  summary: string;
  endpointTested: string;
  authMethodUsed: 'Authorization: apikey header only' | 'apikey query parameter only';
  symbolTested: string;
  httpStatus: number | null;
  latencyMs: number;
  price: number | null;
  parsedResponse: Record<string, unknown> | null;
  errorMessage: string | null;
  headerAttempt: SingleRestAuthAttempt | null;
  queryComparisonAttempt: SingleRestAuthAttempt | null;
  testedAtUtc: string;
}

export interface SingleInstrumentStreamTestResult {
  symbol: string;
  subscriptionSent: boolean;
  subscriptionAccepted: boolean;
  subscriptionStatus: 'ACCEPTED' | 'REJECTED' | 'NO_RESPONSE' | 'CONNECTION_CLOSED';
  rejectionReason: string | null;
  completeSubscriptionResponse: Record<string, unknown> | null;
  realPriceEventsReceived: number;
  lastReceivedPrice: number | null;
  lastReceivedTimestamp: number | null;
  lastReceivedTimestampUtc: string | null;
}

export interface ControlledWebSocketStreamingResult {
  attempted: boolean;
  skippedReason: string | null;
  endpointUrlRedacted: string;
  connectionStatus:
    | 'SKIPPED_AUTH_FAILED'
    | 'CONNECTED'
    | 'CONNECTION_FAILED'
    | 'AUTH_REJECTED';
  authenticated: boolean;
  wsCloseCode: number | null;
  wsCloseReason: string | null;
  testedInstruments: SingleInstrumentStreamTestResult[];
  totalRealPriceEventsReceived: number;
  exactErrorMessages: string[];
  durationMs: number;
  testedAtUtc: string;
}

export interface ControlledAuthVerificationReport {
  provider: 'Twelve Data';
  keyValidation: TwelveDataEnvValidation;
  restAuthentication: TwelveDataRestAuthResult;
  websocketStreaming: ControlledWebSocketStreamingResult;
  verifiedAtUtc: string;
}

function sanitizeJsonObject(
  input: unknown,
  apiKey?: string
): Record<string, unknown> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === 'string') {
      out[k] = redactTwelveDataSecret(v, apiKey);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = v.slice(0, 10).map((item) =>
        typeof item === 'string'
          ? redactTwelveDataSecret(item, apiKey)
          : item && typeof item === 'object'
            ? sanitizeJsonObject(item, apiKey)
            : item
      );
    } else if (typeof v === 'object') {
      out[k] = sanitizeJsonObject(v, apiKey);
    }
  }
  return out;
}

async function executeSinglePriceAuthAttempt(
  symbol: string,
  apiKey: string,
  mode: 'header' | 'query'
): Promise<SingleRestAuthAttempt> {
  const startMs = Date.now();
  const isHeader = mode === 'header';
  const endpointRedacted = isHeader
    ? `${TWELVE_DATA_BASE_URL}/price?symbol=${encodeURIComponent(symbol)}`
    : `${TWELVE_DATA_BASE_URL}/price?symbol=${encodeURIComponent(symbol)}&apikey=[REDACTED]`;
  const requestUrl = isHeader
    ? `${TWELVE_DATA_BASE_URL}/price?symbol=${encodeURIComponent(symbol)}`
    : `${TWELVE_DATA_BASE_URL}/price?symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`;
  const authMethodUsed: SingleRestAuthAttempt['authMethodUsed'] = isHeader
    ? 'Authorization: apikey header only'
    : 'apikey query parameter only';
  const queryParamsRedacted: Record<string, string> = isHeader
    ? { symbol }
    : { symbol, apikey: '[REDACTED]' };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    usageStats.totalUpstreamCalls += 1;
    usageStats.lastCallUtc = formatUtcHms(new Date());

    // Strictly ONE authentication method per request (never header + query simultaneously)
    const headers: Record<string, string> = isHeader
      ? getTwelveDataRestHeaders(apiKey)
      : { Accept: 'application/json' };

    const response = await fetch(requestUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const latencyMs = Date.now() - startMs;
    const httpStatus = response.status;
    const creditHeaders = recordCreditHeaders(response);
    recordAppUpstreamCall();

    let rawParsed: Record<string, unknown> | null = null;
    try {
      const text = await response.text();
      if (text.trim().length > 0) {
        const parsed = JSON.parse(text);
        rawParsed = sanitizeJsonObject(parsed, apiKey);
      }
    } catch {
      rawParsed = null;
    }

    if (rawParsed && (creditHeaders.apiCreditsUsed !== null || creditHeaders.apiCreditsLeft !== null)) {
      rawParsed._creditHeaders = creditHeaders;
    }

    const bodyCode =
      rawParsed && typeof rawParsed.code === 'number' ? rawParsed.code : null;
    const bodyStatus =
      rawParsed && typeof rawParsed.status === 'string'
        ? rawParsed.status.toLowerCase()
        : null;
    const bodyMessage =
      rawParsed && typeof rawParsed.message === 'string' ? rawParsed.message : null;

    const effectiveCode =
      httpStatus !== 200
        ? httpStatus
        : bodyStatus === 'error' && bodyCode !== null
          ? bodyCode
          : 200;

    if (effectiveCode === 401) {
      return {
        method: 'GET',
        endpointRedacted,
        authMethodUsed,
        queryParamsRedacted,
        httpStatus,
        latencyMs,
        authenticated: false,
        classification: 'INVALID_OR_REJECTED_KEY',
        price: null,
        parsedResponse: rawParsed,
        errorMessage: bodyMessage ?? 'API key rejected by Twelve Data.',
      };
    }

    if (effectiveCode === 403) {
      const isPlanMsg = Boolean(bodyMessage && isExplicitPlanRestrictionMessage(bodyMessage));
      return {
        method: 'GET',
        endpointRedacted,
        authMethodUsed,
        queryParamsRedacted,
        httpStatus,
        latencyMs,
        authenticated: false,
        classification: isPlanMsg ? 'INSUFFICIENT_PLAN_PERMISSIONS' : 'UNEXPECTED_RESPONSE',
        price: null,
        parsedResponse: rawParsed,
        errorMessage: bodyMessage ?? 'HTTP 403 Forbidden from Twelve Data.',
      };
    }

    if (effectiveCode === 429) {
      usageStats.rateLimitHits += 1;
      return {
        method: 'GET',
        endpointRedacted,
        authMethodUsed,
        queryParamsRedacted,
        httpStatus,
        latencyMs,
        authenticated: false,
        classification: 'RATE_LIMIT_EXCEEDED',
        price: null,
        parsedResponse: rawParsed,
        errorMessage: bodyMessage ?? 'Twelve Data rate limit exceeded.',
      };
    }

    const numericPrice =
      rawParsed && rawParsed.price !== undefined ? Number(rawParsed.price) : NaN;

    if (httpStatus === 200 && bodyStatus !== 'error' && Number.isFinite(numericPrice) && numericPrice > 0) {
      return {
        method: 'GET',
        endpointRedacted,
        authMethodUsed,
        queryParamsRedacted,
        httpStatus,
        latencyMs,
        authenticated: true,
        classification: 'AUTHENTICATION_SUCCESSFUL',
        price: numericPrice,
        parsedResponse: rawParsed,
        errorMessage: null,
      };
    }

    return {
      method: 'GET',
      endpointRedacted,
      authMethodUsed,
      queryParamsRedacted,
      httpStatus,
      latencyMs,
      authenticated: false,
      classification: 'UNEXPECTED_RESPONSE',
      price: null,
      parsedResponse: rawParsed,
      errorMessage: bodyMessage ?? `Unexpected Twelve Data response (HTTP ${httpStatus}).`,
    };
  } catch (err) {
    clearTimeout(timeout);
    return {
      method: 'GET',
      endpointRedacted,
      authMethodUsed,
      queryParamsRedacted,
      httpStatus: null,
      latencyMs: Date.now() - startMs,
      authenticated: false,
      classification: 'NETWORK_FAILURE',
      price: null,
      parsedResponse: null,
      errorMessage: sanitizeTwelveError(
        err instanceof Error ? err.message : 'Network connection problem reaching Twelve Data.',
        apiKey
      ),
    };
  }
}

function summarizeRestClassification(attempt: SingleRestAuthAttempt, symbol: string): string {
  switch (attempt.classification) {
    case 'AUTHENTICATION_SUCCESSFUL':
      return `HTTP 200: Authentication successful (${symbol} = ${attempt.price}).`;
    case 'INVALID_OR_REJECTED_KEY':
      return 'HTTP 401: Invalid API credentials.';
    case 'INSUFFICIENT_PLAN_PERMISSIONS':
      return 'HTTP 403: Insufficient plan permissions (confirmed by provider response).';
    case 'RATE_LIMIT_EXCEEDED':
      return 'HTTP 429: Credit/rate limit exceeded.';
    case 'NETWORK_FAILURE':
      return 'Network failure: Connection problem.';
    case 'MISSING_SECRET':
      return TWELVE_DATA_MISSING_KEY_MESSAGE;
    default:
      return `HTTP ${attempt.httpStatus ?? 'N/A'}: ${attempt.errorMessage ?? 'Provider error or unavailable symbol.'}`;
  }
}

/**
 * Controlled REST authentication test against official Twelve Data `/price` endpoint.
 * 1. Reads TWELVE_DATA_API_KEY via central opaque config (trims surrounding whitespace only).
 * 2. Sends Request A using ONLY `Authorization: apikey <key>` header (default symbol: AAPL,
 *    never hardcoded as available — verified strictly from Twelve Data's live response).
 * 3. Only if Request A returns HTTP 401 and `compareQueryIf401` is true, sends a completely
 *    separate Request B using ONLY `?apikey=<key>` (zero Authorization header) to rule out
 *    header handling vs. invalid credentials.
 */
export async function verifyTwelveDataRestAuth(
  rawSymbol = 'AAPL',
  options?: { compareQueryIf401?: boolean; force?: boolean }
): Promise<TwelveDataRestAuthResult> {
  const symbol = rawSymbol.trim().toUpperCase() || 'AAPL';
  const compareQueryIf401 = options?.compareQueryIf401 ?? true;
  const force = options?.force ?? false;
  const endpointTested = `${TWELVE_DATA_BASE_URL}/price?symbol=${encodeURIComponent(symbol)}`;
  const validation = validateTwelveDataEnvironment();
  const apiKey = getTwelveDataApiKey();

  // Reuse recent (<120s) verified auth result for the same symbol unless explicitly forced to avoid burning credits
  if (
    !force &&
    lastRestAuthResult &&
    lastRestAuthResult.authenticated &&
    lastRestAuthResult.symbolTested === symbol &&
    Date.now() - Date.parse(lastRestAuthResult.testedAtUtc) < 120_000
  ) {
    usageStats.cacheHits += 1;
    recordStructuredRequestLog({
      symbol,
      timeframe: 'SPOT',
      endpointCategory: 'AUTH_CHECK',
      httpStatus: lastRestAuthResult.httpStatus ?? 200,
      providerResponseStatus: 'cache_hit',
      returnedCandleCount: 0,
      dataTimestamp: lastRestAuthResult.testedAtUtc,
      cacheStatus: 'HIT',
      diagnosticErrorCategory: null,
      errorMessage: null,
      latencyMs: 0,
    });
    return lastRestAuthResult;
  }

  if (!validation.configured || !apiKey) {
    const errMsg = validation.errorMessage ?? TWELVE_DATA_MISSING_KEY_MESSAGE;
    restAuthenticated = false;
    lastStatus = 'AUTHENTICATION_FAILED';
    lastErrorMessage = errMsg;
    lastErrorRecord = {
      category: 'MISSING_SECRET',
      httpStatus: null,
      message: errMsg,
      endpoint: '/price',
      symbol,
      atUtc: new Date().toISOString(),
    };
    const missingResult: TwelveDataRestAuthResult = {
      attempted: false,
      authenticated: false,
      classification: 'MISSING_SECRET',
      summary: errMsg,
      endpointTested,
      authMethodUsed: 'Authorization: apikey header only',
      symbolTested: symbol,
      httpStatus: null,
      latencyMs: 0,
      price: null,
      parsedResponse: null,
      errorMessage: errMsg,
      headerAttempt: null,
      queryComparisonAttempt: null,
      testedAtUtc: new Date().toISOString(),
    };
    lastRestAuthResult = missingResult;
    return missingResult;
  }

  // Step A: Header-only authentication (recommended by Twelve Data docs)
  const headerAttempt = await executeSinglePriceAuthAttempt(symbol, apiKey, 'header');

  // Step B: If Step A returned HTTP 401, test query-parameter-only in a separate request
  let queryComparisonAttempt: SingleRestAuthAttempt | null = null;
  if (
    compareQueryIf401 &&
    !headerAttempt.authenticated &&
    headerAttempt.classification === 'INVALID_OR_REJECTED_KEY'
  ) {
    queryComparisonAttempt = await executeSinglePriceAuthAttempt(symbol, apiKey, 'query');
  }

  const winningAttempt =
    queryComparisonAttempt && queryComparisonAttempt.authenticated
      ? queryComparisonAttempt
      : headerAttempt;

  const checkedNowIso = new Date().toISOString();

  if (winningAttempt.authenticated) {
    restAuthenticated = true;
    lastStatus = 'CONNECTED';
    lastErrorMessage = null;
    lastSuccessfulUpdateUtc = formatUtcHms(new Date());
    lastSuccessfulUpdateEpochMs = Date.now();
    lastSuccessfulRequestRecord = {
      endpoint: '/price',
      symbol,
      httpStatus: winningAttempt.httpStatus ?? 200,
      latencyMs: winningAttempt.latencyMs,
      atUtc: checkedNowIso,
    };
    if (winningAttempt.price !== null) {
      recordVerifiedInstrumentResult(symbol, {
        status: 'AVAILABLE',
        httpStatus: winningAttempt.httpStatus ?? 200,
        price: winningAttempt.price,
        providerMessage: null,
        checkedAtUtc: checkedNowIso,
      });
    }
  } else if (winningAttempt.classification === 'INVALID_OR_REJECTED_KEY') {
    restAuthenticated = false;
    lastStatus = 'AUTHENTICATION_FAILED';
    lastErrorMessage = winningAttempt.errorMessage;
    lastErrorRecord = {
      category: 'INVALID_OR_REJECTED_KEY',
      httpStatus: winningAttempt.httpStatus,
      message: winningAttempt.errorMessage ?? 'HTTP 401: Invalid API credentials.',
      endpoint: '/price',
      symbol,
      atUtc: checkedNowIso,
    };
  } else if (winningAttempt.classification === 'INSUFFICIENT_PLAN_PERMISSIONS') {
    lastStatus = 'LIMITED_ACCESS';
    lastErrorMessage = winningAttempt.errorMessage;
    recordVerifiedInstrumentResult(symbol, {
      status: 'FORBIDDEN_PLAN_RESTRICTION',
      httpStatus: winningAttempt.httpStatus,
      price: null,
      providerMessage: winningAttempt.errorMessage,
      checkedAtUtc: checkedNowIso,
    });
    lastErrorRecord = {
      category: 'INSUFFICIENT_PLAN_PERMISSIONS',
      httpStatus: winningAttempt.httpStatus,
      message: winningAttempt.errorMessage ?? 'HTTP 403: Insufficient plan permissions.',
      endpoint: '/price',
      symbol,
      atUtc: checkedNowIso,
    };
  } else if (winningAttempt.classification === 'RATE_LIMIT_EXCEEDED') {
    lastStatus = 'RATE_LIMIT_REACHED';
    lastErrorMessage = winningAttempt.errorMessage;
    lastErrorRecord = {
      category: 'RATE_LIMIT_EXCEEDED',
      httpStatus: winningAttempt.httpStatus,
      message: winningAttempt.errorMessage ?? 'HTTP 429: Credit/rate limit exceeded.',
      endpoint: '/price',
      symbol,
      atUtc: checkedNowIso,
    };
  } else if (winningAttempt.classification === 'NETWORK_FAILURE') {
    lastStatus = 'DISCONNECTED';
    lastErrorMessage = winningAttempt.errorMessage;
    lastErrorRecord = {
      category: 'NETWORK_FAILURE',
      httpStatus: null,
      message: winningAttempt.errorMessage ?? 'Network failure reaching Twelve Data.',
      endpoint: '/price',
      symbol,
      atUtc: checkedNowIso,
    };
  } else {
    lastErrorMessage = winningAttempt.errorMessage;
    recordVerifiedInstrumentResult(symbol, {
      status: winningAttempt.httpStatus === 403 ? 'FORBIDDEN_OTHER' : 'SYMBOL_ERROR',
      httpStatus: winningAttempt.httpStatus,
      price: null,
      providerMessage: winningAttempt.errorMessage,
      checkedAtUtc: checkedNowIso,
    });
    lastErrorRecord = {
      category: 'UNEXPECTED_RESPONSE',
      httpStatus: winningAttempt.httpStatus,
      message: winningAttempt.errorMessage ?? 'Unexpected provider response.',
      endpoint: '/price',
      symbol,
      atUtc: checkedNowIso,
    };
  }

  const finalResult: TwelveDataRestAuthResult = {
    attempted: true,
    authenticated: winningAttempt.authenticated,
    classification: winningAttempt.classification,
    summary: summarizeRestClassification(winningAttempt, symbol),
    endpointTested: winningAttempt.endpointRedacted,
    authMethodUsed: winningAttempt.authMethodUsed,
    symbolTested: symbol,
    httpStatus: winningAttempt.httpStatus,
    latencyMs: winningAttempt.latencyMs,
    price: winningAttempt.price,
    parsedResponse: winningAttempt.parsedResponse,
    errorMessage: winningAttempt.errorMessage,
    headerAttempt,
    queryComparisonAttempt,
    testedAtUtc: checkedNowIso,
  };
  lastRestAuthResult = finalResult;
  return finalResult;
}

/**
 * Controlled end-to-end verification:
 * 1. Validates TWELVE_DATA_API_KEY as an opaque string.
 * 2. Tests REST authentication against `/price` (Authorization: apikey header only).
 * 3. Respects TWELVE_DATA_WEBSOCKET_SUSPENDED: skips WebSocket entirely during REST-only phase.
 */
export async function runControlledAuthAndStreamingVerification(
  primarySymbol = 'XAU/USD',
  restTestSymbol = 'AAPL',
  options?: { force?: boolean }
): Promise<ControlledAuthVerificationReport> {
  const keyValidation = validateTwelveDataEnvironment();
  const restAuthentication = await verifyTwelveDataRestAuth(restTestSymbol, {
    force: options?.force ?? false,
  });
  const testedAtUtc = new Date().toISOString();

  // STRICT GATE 1: WebSocket temporarily suspended during REST-only phase
  if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
    return {
      provider: 'Twelve Data',
      keyValidation,
      restAuthentication,
      websocketStreaming: {
        attempted: false,
        skippedReason:
          'Twelve Data WebSocket integration is temporarily suspended while REST-only integration is stabilized.',
        endpointUrlRedacted: TWELVE_DATA_WS_URL_REDACTED,
        connectionStatus: 'SKIPPED_AUTH_FAILED',
        authenticated: false,
        wsCloseCode: null,
        wsCloseReason: 'Suspended (REST-only phase)',
        testedInstruments: [],
        totalRealPriceEventsReceived: 0,
        exactErrorMessages: [],
        durationMs: 0,
        testedAtUtc,
      },
      verifiedAtUtc: new Date().toISOString(),
    };
  }

  // STRICT GATE 2: Do NOT attempt WebSocket connection unless REST authentication succeeded
  if (!restAuthentication.authenticated) {
    return {
      provider: 'Twelve Data',
      keyValidation,
      restAuthentication,
      websocketStreaming: {
        attempted: false,
        skippedReason: `WebSocket connection skipped because REST authentication did not succeed (${restAuthentication.summary}).`,
        endpointUrlRedacted: TWELVE_DATA_WS_URL_REDACTED,
        connectionStatus: 'SKIPPED_AUTH_FAILED',
        authenticated: false,
        wsCloseCode: null,
        wsCloseReason: null,
        testedInstruments: [],
        totalRealPriceEventsReceived: 0,
        exactErrorMessages: [],
        durationMs: 0,
        testedAtUtc,
      },
      verifiedAtUtc: new Date().toISOString(),
    };
  }

  const apiKey = getTwelveDataApiKey();
  if (!apiKey) {
    return {
      provider: 'Twelve Data',
      keyValidation: validateTwelveDataEnvironment(),
      restAuthentication,
      websocketStreaming: {
        attempted: false,
        skippedReason: 'TWELVE_DATA_API_KEY unavailable during WebSocket phase.',
        endpointUrlRedacted: TWELVE_DATA_WS_URL_REDACTED,
        connectionStatus: 'SKIPPED_AUTH_FAILED',
        authenticated: false,
        wsCloseCode: null,
        wsCloseReason: null,
        testedInstruments: [],
        totalRealPriceEventsReceived: 0,
        exactErrorMessages: [TWELVE_DATA_MISSING_KEY_MESSAGE],
        durationMs: 0,
        testedAtUtc,
      },
      verifiedAtUtc: new Date().toISOString(),
    };
  }

  const wsStartMs = Date.now();
  const firstSymbol = primarySymbol.trim().toUpperCase() || 'XAU/USD';
  const symbolQueue = [firstSymbol];
  const testedInstruments: SingleInstrumentStreamTestResult[] = [];
  const exactErrorMessages: string[] = [];

  let connectionStatus: ControlledWebSocketStreamingResult['connectionStatus'] = 'CONNECTION_FAILED';
  let wsAuthenticated = false;
  let wsCloseCode: number | null = null;
  let wsCloseReason: string | null = null;
  let totalRealPriceEventsReceived = 0;

  await new Promise<void>((resolve) => {
    let resolved = false;
    let activeIdx = 0;
    let phaseTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    let currentResult: SingleInstrumentStreamTestResult | null = null;
    let ws: WebSocket;

    const finish = () => {
      if (resolved) return;
      resolved = true;
      if (phaseTimer) clearTimeout(phaseTimer);
      if (hardTimer) clearTimeout(hardTimer);
      try {
        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
          ws.close(1000, 'Controlled verification complete');
        }
      } catch {
        // Ignore close errors
      }
      resolve();
    };

    const testNextInstrument = () => {
      if (resolved) return;
      if (activeIdx >= symbolQueue.length) {
        finish();
        return;
      }
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        const sym = symbolQueue[activeIdx];
        testedInstruments.push({
          symbol: sym,
          subscriptionSent: false,
          subscriptionAccepted: false,
          subscriptionStatus: 'CONNECTION_CLOSED',
          rejectionReason: 'WebSocket closed before instrument subscription could be sent.',
          completeSubscriptionResponse: null,
          realPriceEventsReceived: 0,
          lastReceivedPrice: null,
          lastReceivedTimestamp: null,
          lastReceivedTimestampUtc: null,
        });
        finish();
        return;
      }

      const sym = symbolQueue[activeIdx];
      currentResult = {
        symbol: sym,
        subscriptionSent: true,
        subscriptionAccepted: false,
        subscriptionStatus: 'NO_RESPONSE',
        rejectionReason: null,
        completeSubscriptionResponse: null,
        realPriceEventsReceived: 0,
        lastReceivedPrice: null,
        lastReceivedTimestamp: null,
        lastReceivedTimestampUtc: null,
      };
      testedInstruments.push(currentResult);

      try {
        ws.send(JSON.stringify({ action: 'subscribe', params: { symbols: sym } }));
      } catch (err) {
        const msg = sanitizeTwelveError(
          err instanceof Error ? err.message : `Failed sending subscribe frame for ${sym}`,
          apiKey
        );
        currentResult.subscriptionStatus = 'REJECTED';
        currentResult.rejectionReason = msg;
        exactErrorMessages.push(msg);
        finish();
        return;
      }

      phaseTimer = setTimeout(() => {
        activeIdx += 1;
        testNextInstrument();
      }, 4500);
    };

    try {
      ws = new WebSocket(getTwelveDataWsUrl(apiKey));
    } catch (err) {
      const msg = sanitizeTwelveError(
        err instanceof Error ? err.message : 'Failed to create WebSocket connection.',
        apiKey
      );
      exactErrorMessages.push(msg);
      finish();
      return;
    }

    hardTimer = setTimeout(() => finish(), 10_000);

    ws.addEventListener('open', () => {
      connectionStatus = 'CONNECTED';
      testNextInstrument();
    });

    ws.addEventListener('message', (event) => {
      const rawText = sanitizeTwelveError(String(event.data ?? ''), apiKey);
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = sanitizeJsonObject(JSON.parse(rawText), apiKey);
      } catch {
        parsed = null;
      }
      if (!parsed) return;

      const eventName = typeof parsed.event === 'string' ? parsed.event.toLowerCase() : '';
      const statusStr = typeof parsed.status === 'string' ? parsed.status.toLowerCase() : '';

      if (eventName === 'subscribe-status' && currentResult) {
        currentResult.completeSubscriptionResponse = parsed;
        const successList = Array.isArray(parsed.success) ? parsed.success : [];
        const failsList = Array.isArray(parsed.fails) ? parsed.fails : [];

        const matchedSuccess = successList.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            typeof (item as Record<string, unknown>).symbol === 'string' &&
            ((item as Record<string, unknown>).symbol as string).toUpperCase() === currentResult!.symbol
        );
        const matchedFail = failsList.find(
          (item) =>
            item &&
            typeof item === 'object' &&
            typeof (item as Record<string, unknown>).symbol === 'string' &&
            ((item as Record<string, unknown>).symbol as string).toUpperCase() === currentResult!.symbol
        ) as Record<string, unknown> | undefined;

        if (matchedSuccess) {
          currentResult.subscriptionAccepted = true;
          currentResult.subscriptionStatus = 'ACCEPTED';
          wsAuthenticated = true;
        } else if (matchedFail || statusStr === 'error') {
          currentResult.subscriptionAccepted = false;
          currentResult.subscriptionStatus = 'REJECTED';
          const reason =
            (matchedFail && typeof matchedFail.message === 'string' && matchedFail.message) ||
            (typeof parsed.message === 'string' && parsed.message) ||
            'Subscription rejected by Twelve Data WebSocket.';
          currentResult.rejectionReason = redactTwelveDataSecret(reason, apiKey);
          exactErrorMessages.push(`${currentResult.symbol}: ${currentResult.rejectionReason}`);

          if (/apikey|api key|unauthorized|invalid/i.test(currentResult.rejectionReason)) {
            connectionStatus = 'AUTH_REJECTED';
            wsAuthenticated = false;
            finish();
            return;
          }

          // If primary XAU/USD is plan-restricted, fall back sequentially to testing AAPL once
          if (currentResult.symbol !== 'AAPL' && !symbolQueue.includes('AAPL')) {
            symbolQueue.push('AAPL');
            if (phaseTimer) clearTimeout(phaseTimer);
            activeIdx += 1;
            testNextInstrument();
          }
        }
        return;
      }

      if (eventName === 'price') {
        const sym = typeof parsed.symbol === 'string' ? parsed.symbol.trim().toUpperCase() : '';
        const priceVal = Number(parsed.price);
        if (!sym || !Number.isFinite(priceVal) || priceVal <= 0) return;

        const tsRaw = Number(parsed.timestamp);
        const tsSec = Number.isFinite(tsRaw) && tsRaw > 0 ? tsRaw : Math.floor(Date.now() / 1000);
        const tsUtc = new Date(tsSec * 1000).toISOString();

        wsAuthenticated = true;
        totalRealPriceEventsReceived += 1;

        const target = testedInstruments.find((t) => t.symbol === sym) ?? currentResult;
        if (target) {
          target.subscriptionAccepted = true;
          target.subscriptionStatus = 'ACCEPTED';
          target.realPriceEventsReceived += 1;
          target.lastReceivedPrice = priceVal;
          target.lastReceivedTimestamp = tsSec;
          target.lastReceivedTimestampUtc = tsUtc;
        }
      }
    });

    ws.addEventListener('error', (errEvent) => {
      const msg = sanitizeTwelveError(
        (errEvent as unknown as { message?: string })?.message ||
          'WebSocket transport or handshake error.',
        apiKey
      );
      if (!exactErrorMessages.includes(msg)) {
        exactErrorMessages.push(msg);
      }
    });

    ws.addEventListener('close', (closeEvent) => {
      wsCloseCode = closeEvent.code;
      wsCloseReason = closeEvent.reason
        ? sanitizeTwelveError(closeEvent.reason, apiKey)
        : `Code ${closeEvent.code}`;
      if (closeEvent.code === 4001 || closeEvent.code === 4003) {
        connectionStatus = 'AUTH_REJECTED';
      }
      finish();
    });
  });

  return {
    provider: 'Twelve Data',
    keyValidation,
    restAuthentication,
    websocketStreaming: {
      attempted: true,
      skippedReason: null,
      endpointUrlRedacted: TWELVE_DATA_WS_URL_REDACTED,
      connectionStatus,
      authenticated: wsAuthenticated,
      wsCloseCode,
      wsCloseReason,
      testedInstruments,
      totalRealPriceEventsReceived,
      exactErrorMessages,
      durationMs: Date.now() - wsStartMs,
      testedAtUtc: new Date().toISOString(),
    },
    verifiedAtUtc: new Date().toISOString(),
  };
}

// ============================================================================
// REST-Only Instrument Availability, Static Price Snapshots & REST Diagnostics
// ============================================================================

export type InstrumentAvailabilityStatus =
  | 'UNCHECKED'
  | 'AVAILABLE'
  | 'FORBIDDEN_PLAN_RESTRICTION'
  | 'FORBIDDEN_OTHER'
  | 'SYMBOL_ERROR'
  | 'AUTH_FAILED'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE';

export interface VerifiedInstrumentRecord {
  symbol: string;
  status: InstrumentAvailabilityStatus;
  httpStatus: number | null;
  price: number | null;
  providerMessage: string | null;
  checkedAtUtc: string | null;
  fetchedAtEpochMs: number | null;
}

export const TWELVE_DATA_INITIAL_PROBE_SYMBOLS = [
  'AAPL',
  'EUR/USD',
  'XAU/USD',
  'XAG/USD',
  'BTC/USD',
] as const;

export const TWELVE_DATA_TRACKED_INSTRUMENTS = [
  'AAPL',
  'XAU/USD',
  'XAG/USD',
  'EUR/USD',
  'GBP/USD',
  'USD/JPY',
  'BTC/USD',
  'ETH/USD',
] as const;

const PRICE_SNAPSHOT_TTL_CHART_MS = 30_000;
const PRICE_SNAPSHOT_TTL_WATCHLIST_MS = 90_000;

const verifiedInstrumentRegistry = new Map<string, VerifiedInstrumentRecord>();
for (const sym of TWELVE_DATA_TRACKED_INSTRUMENTS) {
  verifiedInstrumentRegistry.set(sym, {
    symbol: sym,
    status: 'UNCHECKED',
    httpStatus: null,
    price: null,
    providerMessage: null,
    checkedAtUtc: null,
    fetchedAtEpochMs: null,
  });
}

function recordVerifiedInstrumentResult(
  rawSymbol: string,
  update: {
    status: InstrumentAvailabilityStatus;
    httpStatus: number | null;
    price: number | null;
    providerMessage: string | null;
    checkedAtUtc: string;
  }
): VerifiedInstrumentRecord {
  const symbol = rawSymbol.trim().toUpperCase();
  const prev = verifiedInstrumentRegistry.get(symbol);
  const record: VerifiedInstrumentRecord = {
    symbol,
    status: update.status,
    httpStatus: update.httpStatus,
    price: update.price !== null ? update.price : prev?.price ?? null,
    providerMessage: update.providerMessage,
    checkedAtUtc: update.checkedAtUtc,
    fetchedAtEpochMs: Date.now(),
  };
  verifiedInstrumentRegistry.set(symbol, record);
  return record;
}

export function getTwelveDataInstrumentAvailabilitySnapshot(): VerifiedInstrumentRecord[] {
  return Array.from(verifiedInstrumentRegistry.values());
}

export interface TwelveDataPriceSnapshotOutcome {
  ok: boolean;
  symbol: string;
  price: number | null;
  fromCache: boolean;
  availabilityStatus: InstrumentAvailabilityStatus;
  httpStatus: number | null;
  fetchedAtUtc: string;
  errorMessage: string | null;
  retryAfterSeconds: number | null;
}

/**
 * Static REST `/price` snapshot retrieval — strictly separated from WebSocket streaming.
 * Never simulates live ticks or fabricates prices.
 * Strictly gated: refuses upstream requests while REST authentication is failing (HTTP 401).
 */
export async function fetchTwelveDataPriceSnapshot(
  rawSymbol: string,
  options?: { priority?: 'CHART' | 'WATCHLIST'; forceRefresh?: boolean }
): Promise<TwelveDataPriceSnapshotOutcome> {
  const symbol = rawSymbol.trim().toUpperCase().replace(/[^A-Za-z0-9/._-]/g, '').slice(0, 24);
  const priority = options?.priority ?? 'WATCHLIST';
  const forceRefresh = options?.forceRefresh ?? false;
  const nowMs = Date.now();
  const nowUtc = new Date(nowMs).toISOString();

  if (!symbol) {
    return {
      ok: false,
      symbol: '',
      price: null,
      fromCache: false,
      availabilityStatus: 'SYMBOL_ERROR',
      httpStatus: 400,
      fetchedAtUtc: nowUtc,
      errorMessage: 'Invalid symbol parameter.',
      retryAfterSeconds: null,
    };
  }

  const cached = verifiedInstrumentRegistry.get(symbol);
  const ttlMs = priority === 'CHART' ? PRICE_SNAPSHOT_TTL_CHART_MS : PRICE_SNAPSHOT_TTL_WATCHLIST_MS;
  if (
    !forceRefresh &&
    cached &&
    cached.status === 'AVAILABLE' &&
    cached.price !== null &&
    cached.fetchedAtEpochMs !== null &&
    nowMs - cached.fetchedAtEpochMs < ttlMs
  ) {
    usageStats.cacheHits += 1;
    return {
      ok: true,
      symbol,
      price: cached.price,
      fromCache: true,
      availabilityStatus: 'AVAILABLE',
      httpStatus: cached.httpStatus ?? 200,
      fetchedAtUtc: cached.checkedAtUtc ?? nowUtc,
      errorMessage: null,
      retryAfterSeconds: null,
    };
  }

  const apiKey = getTwelveDataApiKey();
  if (!apiKey) {
    return {
      ok: false,
      symbol,
      price: null,
      fromCache: false,
      availabilityStatus: 'AUTH_FAILED',
      httpStatus: 401,
      fetchedAtUtc: nowUtc,
      errorMessage: TWELVE_DATA_MISSING_KEY_MESSAGE,
      retryAfterSeconds: null,
    };
  }

  if (restAuthenticated === false && !forceRefresh) {
    return {
      ok: false,
      symbol,
      price: null,
      fromCache: false,
      availabilityStatus: 'AUTH_FAILED',
      httpStatus: 401,
      fetchedAtUtc: nowUtc,
      errorMessage:
        lastErrorMessage ??
        'REST authentication has not succeeded (HTTP 401). Price requests are paused.',
      retryAfterSeconds: null,
    };
  }

  const res = await callTwelveDataEndpoint('/price', { symbol }, apiKey, priority);

  if (!res.ok) {
    let availabilityStatus: InstrumentAvailabilityStatus = 'UNAVAILABLE';
    if (res.errorCategory === 'AUTHENTICATION_FAILED') {
      availabilityStatus = 'AUTH_FAILED';
    } else if (res.errorCategory === 'RATE_LIMIT_REACHED') {
      availabilityStatus = 'RATE_LIMITED';
    } else if (res.httpStatus === 403 || res.apiCode === 403) {
      availabilityStatus =
        res.errorMessage && isExplicitPlanRestrictionMessage(res.errorMessage)
          ? 'FORBIDDEN_PLAN_RESTRICTION'
          : 'FORBIDDEN_OTHER';
    } else if (res.httpStatus === 400 || res.httpStatus === 404 || res.apiCode === 400 || res.apiCode === 404) {
      availabilityStatus =
        res.errorMessage && isExplicitPlanRestrictionMessage(res.errorMessage)
          ? 'FORBIDDEN_PLAN_RESTRICTION'
          : 'SYMBOL_ERROR';
    }

    if (availabilityStatus !== 'RATE_LIMITED') {
      recordVerifiedInstrumentResult(symbol, {
        status: availabilityStatus,
        httpStatus: res.httpStatus,
        price: null,
        providerMessage: res.errorMessage,
        checkedAtUtc: new Date().toISOString(),
      });
    }

    return {
      ok: false,
      symbol,
      price: cached?.price ?? null,
      fromCache: Boolean(cached?.price !== null && availabilityStatus === 'RATE_LIMITED'),
      availabilityStatus,
      httpStatus: res.httpStatus,
      fetchedAtUtc: new Date().toISOString(),
      errorMessage: res.errorMessage ?? `Unable to retrieve REST price for ${symbol}.`,
      retryAfterSeconds: res.retryAfterSeconds,
    };
  }

  const parsedPrice = Number(res.data.price);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
    const msg = `Twelve Data /price returned no valid numeric price for ${symbol}.`;
    recordVerifiedInstrumentResult(symbol, {
      status: 'SYMBOL_ERROR',
      httpStatus: res.httpStatus,
      price: null,
      providerMessage: msg,
      checkedAtUtc: new Date().toISOString(),
    });
    return {
      ok: false,
      symbol,
      price: null,
      fromCache: false,
      availabilityStatus: 'SYMBOL_ERROR',
      httpStatus: res.httpStatus,
      fetchedAtUtc: new Date().toISOString(),
      errorMessage: msg,
      retryAfterSeconds: null,
    };
  }

  const checkedAtUtc = new Date().toISOString();
  recordVerifiedInstrumentResult(symbol, {
    status: 'AVAILABLE',
    httpStatus: res.httpStatus,
    price: parsedPrice,
    providerMessage: null,
    checkedAtUtc,
  });

  return {
    ok: true,
    symbol,
    price: parsedPrice,
    fromCache: false,
    availabilityStatus: 'AVAILABLE',
    httpStatus: res.httpStatus,
    fetchedAtUtc: checkedAtUtc,
    errorMessage: null,
    retryAfterSeconds: null,
  };
}

/**
 * Individually probes instrument availability against Twelve Data REST `/price`.
 * Strictly gated on verified HTTP 200 authentication (runs AAPL auth test first if not yet verified).
 * Never hardcodes AAPL or any other instrument's availability.
 */
export async function probeTwelveDataInstrumentAvailability(
  symbols: readonly string[] = TWELVE_DATA_INITIAL_PROBE_SYMBOLS
): Promise<{
  authPassed: boolean;
  authSummary: string;
  results: VerifiedInstrumentRecord[];
  stoppedEarlyReason: string | null;
}> {
  if (restAuthenticated !== true) {
    const authRes = await verifyTwelveDataRestAuth('AAPL', { compareQueryIf401: true });
    if (!authRes.authenticated) {
      return {
        authPassed: false,
        authSummary: authRes.summary,
        results: getTwelveDataInstrumentAvailabilitySnapshot(),
        stoppedEarlyReason: `Halted instrument probing because initial REST authentication failed (${authRes.summary}).`,
      };
    }
  }

  let stoppedEarlyReason: string | null = null;
  for (const rawSym of symbols) {
    const sym = rawSym.trim().toUpperCase();
    const existing = verifiedInstrumentRegistry.get(sym);
    if (
      existing &&
      existing.status === 'AVAILABLE' &&
      existing.fetchedAtEpochMs !== null &&
      Date.now() - existing.fetchedAtEpochMs < PRICE_SNAPSHOT_TTL_WATCHLIST_MS
    ) {
      continue;
    }
    const outcome = await fetchTwelveDataPriceSnapshot(sym, { priority: 'CHART' });
    if (outcome.availabilityStatus === 'AUTH_FAILED') {
      stoppedEarlyReason = outcome.errorMessage ?? 'Authentication failed during probe.';
      break;
    }
    if (outcome.availabilityStatus === 'RATE_LIMITED') {
      stoppedEarlyReason =
        outcome.errorMessage ?? 'Paused remaining probes to respect 8 credits/minute quota.';
      break;
    }
  }

  return {
    authPassed: restAuthenticated === true,
    authSummary: lastRestAuthResult?.summary ?? 'Authenticated.',
    results: getTwelveDataInstrumentAvailabilitySnapshot(),
    stoppedEarlyReason,
  };
}

export interface TwelveDataRestDiagnosticsReport {
  provider: 'Twelve Data';
  mode: 'REST_ONLY';
  websocketStatus: 'SUSPENDED' | 'ENABLED';
  apiKeyConfigured: 'YES' | 'NO';
  keyValidation: TwelveDataEnvValidation;
  replaceKeyInstructions: string | null;
  restAuthentication: {
    status: 'SUCCESS' | 'FAILED' | 'NOT_TESTED';
    classification: RestAuthClassification | null;
    symbolTested: string;
    httpStatus: number | null;
    latencyMs: number | null;
    authMethodUsed: string | null;
    summary: string;
    providerMessage: string | null;
    headerAttempt: SingleRestAuthAttempt | null;
    queryComparisonAttempt: SingleRestAuthAttempt | null;
    testedAtUtc: string | null;
  };
  currentPriceRetrieval: {
    status: 'SUCCESS' | 'FAILED' | 'NOT_TESTED';
    verifiedAvailableCount: number;
    xauUsdPrice: number | null;
    xauUsdStatus: InstrumentAvailabilityStatus;
    xauUsdMessage: string | null;
  };
  historicalCandleRetrieval: {
    status: 'SUCCESS' | 'FAILED' | 'NOT_TESTED';
    verifiedTimeframes: string[];
    cachedSeriesCount: number;
    cachedCandlesTotal: number;
    restrictedTimeframes: Record<string, string>;
  };
  availableInstruments: VerifiedInstrumentRecord[];
  remainingUsage: {
    plan: string | null;
    headerCreditsUsed: number | null;
    headerCreditsLeft: number | null;
    headerObservedAtUtc: string | null;
    appCallsLastMinute: number;
    appMinuteLimit: number;
    appCallsToday: number;
    appDailyLimit: number;
    totalUpstreamCalls: number;
    cacheHits: number;
    dedupedCalls: number;
    rateLimitHits: number;
    externalUsageCaveat: string;
  };
  lastSuccessfulRequest: {
    endpoint: string;
    symbol: string | null;
    httpStatus: number;
    latencyMs: number;
    atUtc: string;
  } | null;
  lastError: {
    category: string;
    httpStatus: number | null;
    message: string;
    endpoint: string;
    symbol: string | null;
    atUtc: string;
  } | null;
  recentRequests: TwelveDataRequestLogEntry[];
  generatedAtUtc: string;
}

/**
 * Generates the structured Twelve Data REST API Diagnostics report (Section 7).
 * - Never exposes any characters of TWELVE_DATA_API_KEY.
 * - Avoids unnecessary `/api_usage` calls (prefers response headers + local tracking).
 * - Only runs upstream auth/instrument probes when explicitly requested.
 */
export async function getTwelveDataRestDiagnosticsReport(options?: {
  runAuth?: boolean;
  probeInstruments?: boolean;
  authSymbol?: string;
}): Promise<TwelveDataRestDiagnosticsReport> {
  const keyValidation = validateTwelveDataEnvironment();

  if (options?.runAuth) {
    await verifyTwelveDataRestAuth(options.authSymbol || 'AAPL', { compareQueryIf401: true });
  }

  if (options?.probeInstruments && restAuthenticated === true) {
    await probeTwelveDataInstrumentAvailability(TWELVE_DATA_INITIAL_PROBE_SYMBOLS);
  }

  const instruments = getTwelveDataInstrumentAvailabilitySnapshot();
  const availableCount = instruments.filter((i) => i.status === 'AVAILABLE').length;
  const xauRec = instruments.find((i) => i.symbol === 'XAU/USD');
  const usage = getTwelveDataUsageMetrics();

  const authStatus: 'SUCCESS' | 'FAILED' | 'NOT_TESTED' =
    restAuthenticated === true
      ? 'SUCCESS'
      : restAuthenticated === false
        ? 'FAILED'
        : lastRestAuthResult
          ? lastRestAuthResult.authenticated
            ? 'SUCCESS'
            : 'FAILED'
          : 'NOT_TESTED';

  const priceStatus: 'SUCCESS' | 'FAILED' | 'NOT_TESTED' =
    availableCount > 0
      ? 'SUCCESS'
      : instruments.some((i) => i.status !== 'UNCHECKED')
        ? 'FAILED'
        : 'NOT_TESTED';

  const candleStatus: 'SUCCESS' | 'FAILED' | 'NOT_TESTED' =
    usage.cachedCandlesTotal > 0
      ? 'SUCCESS'
      : lastErrorRecord?.endpoint === '/time_series'
        ? 'FAILED'
        : 'NOT_TESTED';

  const restrictedObj: Record<string, string> = {};
  for (const [k, v] of restrictedTimeframes.entries()) {
    restrictedObj[k] = v;
  }

  const needsKeyReplacement =
    !keyValidation.configured ||
    (authStatus === 'FAILED' &&
      (lastRestAuthResult?.classification === 'INVALID_OR_REJECTED_KEY' ||
        lastRestAuthResult?.classification === 'MISSING_SECRET'));

  return {
    provider: 'Twelve Data',
    mode: 'REST_ONLY',
    websocketStatus: TWELVE_DATA_WEBSOCKET_SUSPENDED ? 'SUSPENDED' : 'ENABLED',
    apiKeyConfigured: keyValidation.configured ? 'YES' : 'NO',
    keyValidation,
    replaceKeyInstructions: needsKeyReplacement ? TWELVE_DATA_REPLACE_KEY_INSTRUCTIONS : null,
    restAuthentication: {
      status: authStatus,
      classification: lastRestAuthResult?.classification ?? null,
      symbolTested: lastRestAuthResult?.symbolTested ?? 'AAPL',
      httpStatus: lastRestAuthResult?.httpStatus ?? null,
      latencyMs: lastRestAuthResult?.latencyMs ?? null,
      authMethodUsed: lastRestAuthResult?.authMethodUsed ?? null,
      summary:
        lastRestAuthResult?.summary ??
        (keyValidation.configured
          ? 'API key detected; run Verify REST Auth to execute initial AAPL authentication test.'
          : TWELVE_DATA_MISSING_KEY_MESSAGE),
      providerMessage: lastRestAuthResult?.errorMessage ?? null,
      headerAttempt: lastRestAuthResult?.headerAttempt ?? null,
      queryComparisonAttempt: lastRestAuthResult?.queryComparisonAttempt ?? null,
      testedAtUtc: lastRestAuthResult?.testedAtUtc ?? null,
    },
    currentPriceRetrieval: {
      status: priceStatus,
      verifiedAvailableCount: availableCount,
      xauUsdPrice: xauRec?.price ?? null,
      xauUsdStatus: xauRec?.status ?? 'UNCHECKED',
      xauUsdMessage: xauRec?.providerMessage ?? null,
    },
    historicalCandleRetrieval: {
      status: candleStatus,
      verifiedTimeframes: Array.from(verifiedTimeframes),
      cachedSeriesCount: usage.cachedSeriesCount,
      cachedCandlesTotal: usage.cachedCandlesTotal,
      restrictedTimeframes: restrictedObj,
    },
    availableInstruments: instruments,
    remainingUsage: {
      plan: usage.plan,
      headerCreditsUsed: usage.headerCreditsUsed,
      headerCreditsLeft: usage.headerCreditsLeft,
      headerObservedAtUtc: usage.headerObservedAtUtc,
      appCallsLastMinute: usage.appCallsLastMinute,
      appMinuteLimit: usage.appMinuteLimit,
      appCallsToday: usage.appCallsToday,
      appDailyLimit: usage.appDailyLimit,
      totalUpstreamCalls: usage.totalUpstreamCalls,
      cacheHits: usage.cacheHits,
      dedupedCalls: usage.dedupedCalls,
      rateLimitHits: usage.rateLimitHits,
      externalUsageCaveat: usage.externalUsageCaveat,
    },
    lastSuccessfulRequest: lastSuccessfulRequestRecord,
    lastError: lastErrorRecord,
    recentRequests: getTwelveDataRecentRequestLogs(20),
    generatedAtUtc: new Date().toISOString(),
  };
}




