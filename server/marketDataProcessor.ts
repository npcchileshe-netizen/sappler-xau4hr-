import {
  ALL_KNOWN_INTERVALS,
  METALFLOW_SYMBOL_MAP,
  getMetalflowMarketData,
  getMetalflowProviderSnapshot,
  getMetalflowSpotQuote,
  probeMetalflowDiagnostic,
  runMetalflowConnectionTests,
  type MetalflowProviderSnapshot,
  type MetalflowSpotQuote,
  type ProviderDiagnosticProbeResult,
} from './metalflowService.ts';
import {
  TWELVE_DATA_INTERVAL_MINUTES,
  fetchTwelveDataHistoricalPaginated,
  fetchTwelveDataPriceSnapshot,
  fetchTwelveDataQuote,
  fetchTwelveDataSeries,
  getTwelveDataInstrumentAvailabilitySnapshot,
  getTwelveDataProviderSnapshot,
  getTwelveDataRecentRequestLogs,
  getTwelveDataRestDiagnosticsReport,
  probeTwelveDataDiagnostic,
  probeTwelveDataInstrumentAvailability,
  runControlledAuthAndStreamingVerification,
  runTwelveDataConnectionTests,
  runTwelveDataWebSocketDiagnostic,
  searchTwelveDataSymbols,
  verifyTwelveDataRestAuth,
  type ControlledAuthVerificationReport,
  type TwelveDataDiagnosticErrorCategory,
  type TwelveDataDiagnosticProbeResult,
  type TwelveDataProviderSnapshot,
  type TwelveDataQuoteResult,
  type TwelveDataRequestLogEntry,
  type TwelveDataRestAuthResult,
  type TwelveDataRestDiagnosticsReport,
  type TwelveDataSymbolSearchItem,
  type TwelveDataWebSocketDiagnosticReport,
} from './twelveDataService.ts';
import { validateTwelveDataEnvironment } from './twelveDataConfig.ts';
import { twelveDataWsManager } from './twelveDataWsManager.ts';

export {
  fetchTwelveDataPriceSnapshot,
  fetchTwelveDataQuote,
  getTwelveDataInstrumentAvailabilitySnapshot,
  getTwelveDataRecentRequestLogs,
  getTwelveDataRestDiagnosticsReport,
  probeMetalflowDiagnostic,
  probeTwelveDataDiagnostic,
  probeTwelveDataInstrumentAvailability,
  runControlledAuthAndStreamingVerification,
  runTwelveDataConnectionTests,
  runTwelveDataWebSocketDiagnostic,
  searchTwelveDataSymbols,
  verifyTwelveDataRestAuth,
  type ControlledAuthVerificationReport,
  type ProviderDiagnosticProbeResult,
  type TwelveDataDiagnosticErrorCategory,
  type TwelveDataDiagnosticProbeResult,
  type TwelveDataQuoteResult,
  type TwelveDataRequestLogEntry,
  type TwelveDataRestAuthResult,
  type TwelveDataRestDiagnosticsReport,
  type TwelveDataSymbolSearchItem,
  type TwelveDataWebSocketDiagnosticReport,
};

export type MarketProviderName = 'MetalflowAPI' | 'Twelve Data';

export interface NormalizedCandle {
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
  provider: MarketProviderName;
}

export interface NormalizationReport {
  candles: NormalizedCandle[];
  duplicatesRemoved: number;
  invalidDropped: number;
  missingCandlesCount: number;
  missingGapSamples: string[];
  incompleteCandlePresent: boolean;
  completeCount: number;
  incompleteCount: number;
}

export interface DualProviderStatusSnapshot {
  fetchedAtUtc: string;
  metalflow: MetalflowProviderSnapshot;
  twelveData: TwelveDataProviderSnapshot;
}

const INTRADAY_INTERVALS = new Set(['1min', '5min', '15min', '30min', '1h', '4h']);

function formatUtcHms(date: Date): string {
  return date.toISOString().slice(11, 19);
}

function inferSymbolPrecision(symbol: string): number {
  const upper = symbol.trim().toUpperCase();
  if (/JPY/i.test(upper)) return 3;
  if (/^US(10|02|30)Y|DE10Y|UK10Y/i.test(upper)) return 3;
  if (/^(XAU|XAG|XPT|XPD|BTC|ETH|SOL|BNB)/i.test(upper)) return 2;
  if (/^[A-Z]{3}\/[A-Z]{3}$/.test(upper)) return 5;
  return 2;
}

function isWeekendMarketClosed(ms: number): boolean {
  const d = new Date(ms);
  const day = d.getUTCDay();
  const hour = d.getUTCHours();
  if (day === 6) return true; // Saturday UTC
  if (day === 5 && hour >= 22) return true; // Friday after 22:00 UTC
  if (day === 0 && hour < 22) return true; // Sunday before 22:00 UTC
  return false;
}

/**
 * Central market data processing & validation pipeline.
 * Operates strictly on single-provider datasets (never blends candles across providers).
 */
export function normalizeAndValidateSeries(
  rawCandles: Array<Record<string, unknown>>,
  intervalMinutes: number,
  provider: MarketProviderName,
  precision: number
): NormalizationReport {
  const byTimestamp = new Map<number, NormalizedCandle>();
  let duplicatesRemoved = 0;
  let invalidDropped = 0;
  const nowMs = Date.now();
  const intervalMs = Math.max(1, intervalMinutes) * 60_000;
  const roundP = (v: number) => Number(v.toFixed(precision));

  for (const raw of rawCandles) {
    const ts = Number(raw.timestamp);
    const open = Number(raw.open);
    const high = Number(raw.high);
    const low = Number(raw.low);
    const close = Number(raw.close);
    const vol = Number(raw.volume ?? 0);

    if (
      !Number.isFinite(ts) ||
      ts <= 0 ||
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
      invalidDropped += 1;
      continue;
    }

    if (byTimestamp.has(ts)) {
      duplicatesRemoved += 1;
    }

    const safeOpen = roundP(open);
    const safeClose = roundP(close);
    const safeHigh = roundP(Math.max(high, open, close));
    const safeLow = roundP(Math.min(low, open, close));
    const utcStr =
      typeof raw.datetimeUtc === 'string' && raw.datetimeUtc.trim()
        ? raw.datetimeUtc.trim()
        : new Date(ts).toISOString().replace('T', ' ').slice(0, 19);

    const isComplete =
      typeof raw.isComplete === 'boolean' ? raw.isComplete : ts + intervalMs <= nowMs;

    byTimestamp.set(ts, {
      timestamp: ts,
      open: safeOpen,
      high: safeHigh,
      low: safeLow,
      close: safeClose,
      volume: Number.isFinite(vol) && vol > 0 ? vol : 0,
      previousClose: null,
      datetimeUtc: utcStr,
      isComplete,
      isOhlcTrue: typeof raw.isOhlcTrue === 'boolean' ? raw.isOhlcTrue : true,
      provider,
    });
  }

  const sorted = Array.from(byTimestamp.values()).sort((a, b) => a.timestamp - b.timestamp);

  let missingCandlesCount = 0;
  const missingGapSamples: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    sorted[i].previousClose = i > 0 ? sorted[i - 1].close : null;
    if (i < sorted.length - 1) {
      sorted[i].isComplete = true;
    } else {
      sorted[i].isComplete = sorted[i].timestamp + intervalMs <= nowMs;
    }
    if (i > 0) {
      const gapMs = sorted[i].timestamp - sorted[i - 1].timestamp;
      if (gapMs > intervalMs * 1.5 && gapMs <= 14 * 24 * 3600_000) {
        let cursor = sorted[i - 1].timestamp + intervalMs;
        let safety = 0;
        let gapMissingHere = 0;
        let firstGapCursor: number | null = null;
        while (cursor < sorted[i].timestamp - intervalMs * 0.25 && safety < 1500) {
          if (!isWeekendMarketClosed(cursor)) {
            missingCandlesCount += 1;
            gapMissingHere += 1;
            if (firstGapCursor === null) firstGapCursor = cursor;
          }
          cursor += intervalMs;
          safety += 1;
        }
        if (gapMissingHere > 0 && firstGapCursor !== null && missingGapSamples.length < 6) {
          const tsLabel = new Date(firstGapCursor).toISOString().replace('T', ' ').slice(0, 16);
          missingGapSamples.push(`${tsLabel} UTC (${gapMissingHere} missing bar${gapMissingHere > 1 ? 's' : ''})`);
        }
      }
    }
  }

  const incompleteCount = sorted.filter((c) => !c.isComplete).length;
  const incompleteCandlePresent = incompleteCount > 0;
  const completeCount = sorted.length - incompleteCount;

  return {
    candles: sorted,
    duplicatesRemoved,
    invalidDropped,
    missingCandlesCount,
    missingGapSamples,
    incompleteCandlePresent,
    completeCount,
    incompleteCount,
  };
}

function mapTwelveErrorToFeedStatus(
  errorCategory:
    | 'AUTHENTICATION_FAILED'
    | 'LIMITED_ACCESS'
    | 'RATE_LIMIT_REACHED'
    | 'DATA_UNAVAILABLE'
    | 'DISCONNECTED'
    | null,
  diagnosticErrorCategory?: TwelveDataDiagnosticErrorCategory | null
): string {
  if (diagnosticErrorCategory) {
    switch (diagnosticErrorCategory) {
      case 'HTTP_AUTH_FAILURE':
        return validateTwelveDataEnvironment().configured ? 'ERROR' : 'MISSING_KEY';
      case 'UNSUPPORTED_SYMBOL':
        return 'UNSUPPORTED_SYMBOL';
      case 'SUBSCRIPTION_RESTRICTION':
        return 'LIMITED_ACCESS';
      case 'INSUFFICIENT_API_CREDITS':
      case 'RATE_LIMIT_EXCEEDED':
        return 'RATE_LIMITED';
      case 'INVALID_TIMEFRAME':
        return 'UNSUPPORTED_TIMEFRAME';
      case 'EMPTY_RESPONSE':
      case 'BACKEND_PARSING_ERROR':
      case 'NETWORK_FAILURE':
        return 'ERROR';
    }
  }
  switch (errorCategory) {
    case 'AUTHENTICATION_FAILED':
      return validateTwelveDataEnvironment().configured ? 'ERROR' : 'MISSING_KEY';
    case 'LIMITED_ACCESS':
      return 'LIMITED_ACCESS';
    case 'RATE_LIMIT_REACHED':
      return 'RATE_LIMITED';
    case 'DATA_UNAVAILABLE':
      return 'UNSUPPORTED_TIMEFRAME';
    default:
      return 'ERROR';
  }
}

export function getDualProviderStatus(): DualProviderStatusSnapshot {
  return {
    fetchedAtUtc: formatUtcHms(new Date()),
    metalflow: getMetalflowProviderSnapshot(),
    twelveData: getTwelveDataProviderSnapshot(),
  };
}

/**
 * Primary Twelve Data Market Data Router with MetalflowAPI Daily Fallback (Precious Metals)
 *
 * Distribution rules:
 * - Primary Provider (ALL timeframes M1, M5, M15, M30, H1, H4, D1, W1 & all asset classes): Twelve Data REST + WebSocket
 * - Daily Fallback (1day precious metals only): If Twelve Data 1day fails or rate-limits, seamlessly fall back to MetalflowAPI 1day.
 * - Intraday & Weekly candles: Strictly served from Twelve Data; never fabricated or substituted with daily candles.
 */
export async function getDualProviderMarketData(
  rawSymbol: string,
  rawInterval: string,
  forceRefresh: boolean,
  requestedOutputSize?: number
): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
  const symbol = rawSymbol.trim().toUpperCase();
  const interval = rawInterval.trim();
  const precision = inferSymbolPrecision(symbol);
  const intervalMinutes = TWELVE_DATA_INTERVAL_MINUTES[interval] ?? 240;

  if (!ALL_KNOWN_INTERVALS.has(interval)) {
    return {
      httpStatus: 400,
      body: {
        status: 'ERROR',
        provider: 'Twelve Data',
        symbol,
        interval,
        candles: [],
        providers: getDualProviderStatus(),
        errorMessage: `Unrecognized chart interval: ${interval}. Supported: 1min, 5min, 15min, 30min, 1h, 4h, 1day, 1week.`,
      },
    };
  }

  const isMetalflowSymbol = Boolean(METALFLOW_SYMBOL_MAP[symbol]);
  const liveTick = twelveDataWsManager.getLatestLiveTick(symbol); // null while WebSocket is suspended
  const dataGranularity = INTRADAY_INTERVALS.has(interval) ? 'INTRADAY_OHLC' : 'DAILY_OHLC';

  // Strict Twelve Data REST-only mode across ALL 8 timeframes (no silent MetalflowAPI fallback)
  const twelveRes = await fetchTwelveDataSeries(symbol, interval, forceRefresh, requestedOutputSize);

  if (twelveRes.ok && twelveRes.candles.length > 0) {
    const normalized = normalizeAndValidateSeries(
      twelveRes.candles as unknown as Array<Record<string, unknown>>,
      intervalMinutes,
      'Twelve Data',
      precision
    );

    const feedStatus =
      twelveRes.errorCategory === 'RATE_LIMIT_REACHED'
        ? 'RATE_LIMITED'
        : twelveRes.fromCache
          ? 'CACHED'
          : 'LIVE';

    return {
      httpStatus: 200,
      body: {
        status: feedStatus,
        fromCache: twelveRes.fromCache,
        provider: 'Twelve Data',
        fallbackUsed: false,
        fallbackReason: null,
        symbol,
        interval,
        candles: normalized.candles,
        liveTick,
        referenceSpotQuote: null,
        requestDiagnostic: twelveRes.requestLog,
        meta: {
          currencyBase: twelveRes.currencyBase,
          currencyQuote: twelveRes.currencyQuote,
          instrumentType: twelveRes.instrumentType,
          exchange: twelveRes.exchange,
          exchangeTimezone: twelveRes.exchangeTimezone,
          rawLatestDatetime: twelveRes.rawLatestDatetime,
          planTier: getTwelveDataProviderSnapshot().apiUsage.plan,
          delaySeconds: null,
          dataGranularity,
          missingCandlesCount: normalized.missingCandlesCount,
          missingGapSamples: normalized.missingGapSamples,
          completeCandleCount: normalized.completeCount,
          incompleteCandleCount: normalized.incompleteCount,
          duplicatesRemoved: normalized.duplicatesRemoved,
          invalidDropped: normalized.invalidDropped,
          incompleteCandlePresent: normalized.incompleteCandlePresent,
          hasReliableVolume: twelveRes.hasReliableVolume,
          bidAskAvailable: false,
        },
        fetchedAtUtc: twelveRes.fetchedAtUtc,
        fetchedAtEpochMillis: twelveRes.fetchedAtEpochMs,
        providers: getDualProviderStatus(),
        diagnosticErrorCategory: twelveRes.diagnosticErrorCategory,
        errorMessage: twelveRes.errorMessage,
      },
    };
  }

  const mappedStatus = mapTwelveErrorToFeedStatus(
    twelveRes.errorCategory,
    twelveRes.diagnosticErrorCategory
  );
  const now = new Date();
  const reasonDetail =
    twelveRes.errorMessage || `Twelve Data REST could not retrieve ${symbol} ${interval} candles.`;

  return {
    httpStatus: 200,
    body: {
      status: mappedStatus,
      provider: 'Twelve Data',
      fallbackUsed: false,
      fallbackReason:
        'Strict Twelve Data REST-only mode active. Silent provider fallback is disabled and historical candles are never fabricated.',
      symbol,
      interval,
      candles: [],
      liveTick: null,
      referenceSpotQuote: null,
      requestDiagnostic: twelveRes.requestLog,
      diagnosticErrorCategory: twelveRes.diagnosticErrorCategory,
      meta: {
        currencyBase: symbol.split('/')[0] ?? symbol,
        currencyQuote: symbol.split('/')[1] ?? 'USD',
        instrumentType: isMetalflowSymbol ? 'Precious Metal' : 'Instrument',
        planTier: getTwelveDataProviderSnapshot().apiUsage.plan,
        delaySeconds: null,
        dataGranularity: null,
        missingCandlesCount: 0,
        missingGapSamples: [],
        completeCandleCount: 0,
        incompleteCandleCount: 0,
        duplicatesRemoved: 0,
        invalidDropped: 0,
        incompleteCandlePresent: false,
        hasReliableVolume: false,
        bidAskAvailable: false,
      },
      fetchedAtUtc: formatUtcHms(now),
      fetchedAtEpochMillis: now.getTime(),
      providers: getDualProviderStatus(),
      errorMessage: reasonDetail,
    },
  };
}

/**
 * Extended Historical Backtesting Data Router (`/api/market-data/history`).
 * Uses strict Twelve Data pagination (`end_date`, up to 5,000 bars/credit, max 3 pages = 15,000 bars)
 * without ever blending delayed Metalflow quotes or fabricating historical candles.
 */
export async function getExtendedHistoricalMarketData(
  rawSymbol: string,
  rawInterval: string,
  options: {
    targetBars?: number;
    maxPages?: number;
    requestedStartDateUtc?: string | null;
    forceRefresh?: boolean;
  } = {}
): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
  const symbol = rawSymbol.trim().toUpperCase();
  const interval = rawInterval.trim();
  const precision = inferSymbolPrecision(symbol);
  const intervalMinutes = TWELVE_DATA_INTERVAL_MINUTES[interval] ?? 240;

  if (!ALL_KNOWN_INTERVALS.has(interval)) {
    return {
      httpStatus: 400,
      body: {
        status: 'ERROR',
        provider: 'Twelve Data',
        symbol,
        interval,
        candles: [],
        providers: getDualProviderStatus(),
        errorMessage: `Unsupported chart interval: ${interval}.`,
      },
    };
  }

  const twelveRes = await fetchTwelveDataHistoricalPaginated(symbol, interval, options);
  const dataGranularity = INTRADAY_INTERVALS.has(interval) ? 'INTRADAY_OHLC' : 'DAILY_OHLC';

  if (twelveRes.ok && twelveRes.candles.length > 0) {
    const normalized = normalizeAndValidateSeries(
      twelveRes.candles as unknown as Array<Record<string, unknown>>,
      intervalMinutes,
      'Twelve Data',
      precision
    );
    const completeCandles = normalized.candles.filter((c) => c.isComplete !== false);
    const earliest = completeCandles[0] ?? normalized.candles[0] ?? null;
    const latest = completeCandles[completeCandles.length - 1] ?? normalized.candles[normalized.candles.length - 1] ?? null;
    const coverageHours =
      earliest && latest
        ? Number((((latest.timestamp + intervalMinutes * 60_000) - earliest.timestamp) / 3_600_000).toFixed(1))
        : 0;
    const coverageDays = Number((coverageHours / 24).toFixed(1));

    const feedStatus =
      twelveRes.errorCategory === 'RATE_LIMIT_REACHED'
        ? 'RATE_LIMITED'
        : twelveRes.fromCache
          ? 'CACHED'
          : 'LIVE';

    return {
      httpStatus: 200,
      body: {
        status: feedStatus,
        fromCache: twelveRes.fromCache,
        provider: 'Twelve Data',
        fallbackUsed: false,
        fallbackReason: null,
        symbol,
        interval,
        candles: normalized.candles,
        pagination: {
          pagesFetched: twelveRes.pagesFetched,
          providerMaxPerRequest: twelveRes.providerMaxPerRequest,
          maxSupportedPages: twelveRes.maxSupportedPages,
          requestedTargetBars: twelveRes.requestedTargetBars,
          requestedStartDateUtc: twelveRes.requestedStartDateUtc,
          paginationStatus: twelveRes.paginationStatus,
          paginationNote: twelveRes.paginationNote,
        },
        coverage: {
          earliestVerifiedUtc: earliest?.datetimeUtc ?? null,
          latestVerifiedUtc: latest?.datetimeUtc ?? null,
          totalCandles: normalized.candles.length,
          completeCandleCount: normalized.completeCount,
          incompleteCandleCount: normalized.incompleteCount,
          coverageHours,
          coverageDays,
          missingCandlesCount: normalized.missingCandlesCount,
          missingGapSamples: normalized.missingGapSamples,
        },
        meta: {
          currencyBase: twelveRes.currencyBase,
          currencyQuote: twelveRes.currencyQuote,
          instrumentType: twelveRes.instrumentType,
          exchange: twelveRes.exchange,
          exchangeTimezone: twelveRes.exchangeTimezone,
          rawLatestDatetime: twelveRes.rawLatestDatetime,
          planTier: getTwelveDataProviderSnapshot().apiUsage.plan,
          delaySeconds: null,
          dataGranularity,
          missingCandlesCount: normalized.missingCandlesCount,
          missingGapSamples: normalized.missingGapSamples,
          completeCandleCount: normalized.completeCount,
          incompleteCandleCount: normalized.incompleteCount,
          duplicatesRemoved: normalized.duplicatesRemoved,
          invalidDropped: normalized.invalidDropped,
          incompleteCandlePresent: normalized.incompleteCandlePresent,
          hasReliableVolume: twelveRes.hasReliableVolume,
          bidAskAvailable: false,
        },
        fetchedAtUtc: twelveRes.fetchedAtUtc,
        fetchedAtEpochMillis: twelveRes.fetchedAtEpochMs,
        providers: getDualProviderStatus(),
        diagnosticErrorCategory: twelveRes.diagnosticErrorCategory,
        errorMessage: twelveRes.errorMessage,
      },
    };
  }

  const mappedStatus = mapTwelveErrorToFeedStatus(
    twelveRes.errorCategory,
    twelveRes.diagnosticErrorCategory
  );
  return {
    httpStatus: 200,
    body: {
      status: mappedStatus,
      provider: 'Twelve Data',
      fallbackUsed: false,
      symbol,
      interval,
      candles: [],
      pagination: {
        pagesFetched: twelveRes.pagesFetched,
        providerMaxPerRequest: twelveRes.providerMaxPerRequest,
        maxSupportedPages: twelveRes.maxSupportedPages,
        requestedTargetBars: twelveRes.requestedTargetBars,
        requestedStartDateUtc: twelveRes.requestedStartDateUtc,
        paginationStatus: twelveRes.paginationStatus,
        paginationNote: twelveRes.paginationNote,
      },
      fetchedAtUtc: twelveRes.fetchedAtUtc,
      fetchedAtEpochMillis: twelveRes.fetchedAtEpochMs,
      providers: getDualProviderStatus(),
      errorMessage: twelveRes.errorMessage ?? twelveRes.paginationNote,
    },
  };
}

export async function runDualProviderConnectionTests(): Promise<Record<string, unknown>> {
  const [metalflowReport, twelveDataReport] = await Promise.all([
    runMetalflowConnectionTests(),
    runTwelveDataConnectionTests(),
  ]);

  return {
    testedAtUtc: new Date().toISOString(),
    overallBothConnected: Boolean(metalflowReport.overallPass && twelveDataReport.overallPass),
    metalflow: metalflowReport,
    twelveData: twelveDataReport,
    twelveDataWs: twelveDataWsManager.getSnapshot(),
    providers: getDualProviderStatus(),
  };
}
